import createBergamotModule, {
	BergamotEmscriptenModule,
	BergamotEmscriptenModuleConfig,
} from '../../build/bergamot-translator-worker';

import { BergamotEngineOptions } from './types';

const GEMM_TO_FALLBACK_FUNCTIONS_MAP = {
	/* eslint-disable camelcase */
	int8_prepare_a: 'int8PrepareAFallback',
	int8_prepare_b: 'int8PrepareBFallback',
	int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback',
	int8_prepare_b_from_quantized_transposed:
		'int8PrepareBFromQuantizedTransposedFallback',
	int8_prepare_bias: 'int8PrepareBiasFallback',
	int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback',
	int8_select_columns_of_b: 'int8SelectColumnsOfBFallback',
	/* eslint-enable camelcase */
} as const;

const isNodeEnvironment = (): boolean =>
	typeof process === 'object' &&
	typeof process.versions === 'object' &&
	typeof process.versions.node === 'string';

const findWasmMemory = (imports: WebAssembly.Imports): WebAssembly.Memory | null => {
	for (const namespace of Object.values(imports)) {
		for (const value of Object.values(namespace)) {
			if (value instanceof WebAssembly.Memory) {
				return value;
			}
		}
	}
	return null;
};

const linkFallbackIntGemm = (
	moduleRef: Record<string, unknown>,
): WebAssembly.ModuleImports => {
	const exportsMap: WebAssembly.ModuleImports = {};

	for (const [key, fallbackName] of Object.entries(GEMM_TO_FALLBACK_FUNCTIONS_MAP)) {
		exportsMap[key] = (...args: unknown[]) => {
			const prefixedFn = moduleRef[`_${fallbackName}`];
			if (typeof prefixedFn === 'function') {
				return (prefixedFn as (...fnArgs: unknown[]) => unknown)(...args);
			}

			const asm = moduleRef['asm'] as
				| Record<string, (...fnArgs: unknown[]) => unknown>
				| undefined;
			const asmFn = asm?.[fallbackName];
			if (typeof asmFn === 'function') {
				return asmFn(...args);
			}

			throw new Error(
				`Bergamot fallback GEMM function "${fallbackName}" is not available`,
			);
		};
	}

	return exportsMap;
};

const linkNativeIntGemm = (
	imports: WebAssembly.Imports,
	moduleRef: Record<string, unknown>,
): WebAssembly.ModuleImports => {
	const mozIntGemm = (
		WebAssembly as unknown as { mozIntGemm?: () => WebAssembly.Module }
	).mozIntGemm;

	if (!mozIntGemm) {
		return linkFallbackIntGemm(moduleRef);
	}

	const memory = findWasmMemory(imports);
	if (!memory) {
		return linkFallbackIntGemm(moduleRef);
	}

	const instance = new WebAssembly.Instance(mozIntGemm(), {
		'': { memory },
	});

	const hasAllExports = Object.keys(GEMM_TO_FALLBACK_FUNCTIONS_MAP).every(
		(fnName) => fnName in instance.exports,
	);
	if (!hasAllExports) {
		return linkFallbackIntGemm(moduleRef);
	}

	return instance.exports;
};

const loadWasmBinaryBytes = async (
	options: BergamotEngineOptions,
): Promise<ArrayBuffer | Uint8Array> => {
	if (options.wasmBinary) {
		return options.wasmBinary;
	}

	if (options.wasmUrl) {
		const response = await fetch(options.wasmUrl);
		if (!response.ok) {
			throw new Error(
				`Failed to fetch Bergamot WASM binary from "${options.wasmUrl}" (status ${response.status})`,
			);
		}
		return response.arrayBuffer();
	}

	if (isNodeEnvironment()) {
		const [fs, path] = await Promise.all([
			import('node:fs/promises'),
			import('node:path'),
		]);
		const wasmPath = path.resolve(
			__dirname,
			'../../build/bergamot-translator-worker.wasm',
		);
		const fileBuffer = await fs.readFile(wasmPath);
		return new Uint8Array(
			fileBuffer.buffer,
			fileBuffer.byteOffset,
			fileBuffer.byteLength,
		);
	}

	const response = await fetch('./bergamot-translator-worker.wasm');
	if (!response.ok) {
		throw new Error(
			`Failed to fetch Bergamot WASM binary (status ${response.status}). Provide "wasmUrl" or "wasmBinary" in options.`,
		);
	}
	return response.arrayBuffer();
};

export const loadBergamotWasmModule = async (
	options: BergamotEngineOptions,
): Promise<BergamotEmscriptenModule> => {
	const wasmBytes = await loadWasmBinaryBytes(options);
	const moduleConfig: BergamotEmscriptenModuleConfig = {};

	let instantiateReject: ((error: unknown) => void) | null = null;
	const instantiateErrorPromise = new Promise<never>((_resolve, reject) => {
		instantiateReject = reject;
	});

	moduleConfig.instantiateWasm = (imports, successCallback) => {
		const gemmImports = options.useNativeIntGemm
			? linkNativeIntGemm(imports, moduleConfig as Record<string, unknown>)
			: linkFallbackIntGemm(moduleConfig as Record<string, unknown>);

		const fullImports: WebAssembly.Imports = {
			...imports,
			// eslint-disable-next-line camelcase
			wasm_gemm: gemmImports,
		};

		WebAssembly.instantiate(wasmBytes, fullImports)
			.then((result) => {
				const instance = 'instance' in result ? result.instance : result;
				successCallback(instance);
			})
			.catch((error: unknown) => {
				instantiateReject?.(error);
			});

		return {};
	};

	return Promise.race([createBergamotModule(moduleConfig), instantiateErrorPromise]);
};
