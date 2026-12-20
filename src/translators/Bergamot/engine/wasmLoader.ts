import createBergamotModule, {
	type BergamotEmscriptenModule,
} from '@anylang/bergamot-wasm';

import { BergamotEngineOptions } from './types';

const BERGAMOT_WASM_SPECIFIER = '@anylang/bergamot-wasm/wasm';

const isNodeEnvironment = (): boolean =>
	typeof process === 'object' &&
	typeof process.versions === 'object' &&
	typeof process.versions.node === 'string';

const dynamicImport = <T>(specifier: string): Promise<T> =>
	// Use a variable specifier so browser bundlers (Vite/Webpack) do not statically
	// try to bundle Node built-ins (`node:fs/promises`, `node:module`).
	import(/* @vite-ignore */ /* webpackIgnore: true */ specifier) as Promise<T>;

const resolveNodeWasmPath = async (): Promise<string> => {
	const mod = await dynamicImport<typeof import('node:module')>('node:module');
	const nodeRequire = mod.createRequire(import.meta.url);
	return nodeRequire.resolve(BERGAMOT_WASM_SPECIFIER);
};

const resolveDefaultBrowserWasmUrl = (): string => {
	if (typeof self !== 'undefined' && typeof self.location.href === 'string') {
		return new URL('./bergamot-translator-worker.wasm', self.location.href).href;
	}
	return './bergamot-translator-worker.wasm';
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
		const fs =
			await dynamicImport<typeof import('node:fs/promises')>('node:fs/promises');
		const wasmPath = await resolveNodeWasmPath();
		const fileBuffer = await fs.readFile(wasmPath);
		return new Uint8Array(
			fileBuffer.buffer,
			fileBuffer.byteOffset,
			fileBuffer.byteLength,
		);
	}

	const defaultUrl = resolveDefaultBrowserWasmUrl();
	const response = await fetch(defaultUrl);
	if (!response.ok) {
		throw new Error(
			`Failed to fetch Bergamot WASM binary from "${defaultUrl}" (status ${response.status}). Provide "wasmUrl" or "wasmBinary" in options.`,
		);
	}
	return response.arrayBuffer();
};

/**
 * Instantiates a fresh, isolated Bergamot Emscripten WASM module instance.
 * Works identically in Node.js (CJS & ESM), browsers, and Web Workers.
 */
export const loadBergamotWasmModule = async (
	options: BergamotEngineOptions,
): Promise<BergamotEmscriptenModule> => {
	const wasmBinary = await loadWasmBinaryBytes(options);
	return createBergamotModule({ wasmBinary });
};
