import createBergamotModule, {
	BergamotEmscriptenModule,
} from '../../build/bergamot-translator-worker';

import { BergamotEngineOptions } from './types';

const isNodeEnvironment = (): boolean =>
	typeof process === 'object' &&
	typeof process.versions === 'object' &&
	typeof process.versions.node === 'string';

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
