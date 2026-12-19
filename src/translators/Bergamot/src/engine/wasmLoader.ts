import createBergamotModule from '../../build/bergamot-translator-worker';

import { BergamotEmscriptenModule } from './emscriptenTypes';
import { BergamotEngineOptions } from './types';

const isNodeEnvironment = (): boolean =>
	typeof process === 'object' &&
	typeof process.versions === 'object' &&
	typeof process.versions.node === 'string';

const dynamicImport = <T>(specifier: string): Promise<T> =>
	// Use a variable specifier so browser bundlers (Vite/Webpack) do not statically
	// try to bundle Node built-ins (`node:fs/promises`, `node:path`, `node:url`).
	import(/* @vite-ignore */ /* webpackIgnore: true */ specifier) as Promise<T>;

const resolveNodeWasmPath = async (): Promise<string> => {
	const [path, url] = await Promise.all([
		dynamicImport<typeof import('node:path')>('node:path'),
		dynamicImport<typeof import('node:url')>('node:url'),
	]);

	if (typeof __dirname === 'string') {
		return path.resolve(__dirname, '../../build/bergamot-translator-worker.wasm');
	}

	// Native Node.js ESM: resolve from the current module's file URL via stack/caller or fallback
	const stack = new Error().stack ?? '';
	const fileUrlMatch = /file:\/\/[^\s):]+/.exec(stack);
	if (fileUrlMatch) {
		const currentDir = path.dirname(url.fileURLToPath(fileUrlMatch[0]));
		return path.resolve(currentDir, '../../build/bergamot-translator-worker.wasm');
	}

	throw new Error(
		'Could not determine Bergamot WASM binary path in Node ESM. Provide "wasmBinary" in engineOptions.',
	);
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
