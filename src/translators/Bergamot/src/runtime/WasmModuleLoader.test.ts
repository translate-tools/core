import {
	BrowserBergamotModuleLoader,
	NodeBergamotModuleLoader,
} from './WasmModuleLoader';

describe('BrowserBergamotModuleLoader', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		delete (globalThis as typeof globalThis & { Module?: unknown }).Module;
	});

	test('loads the glue script and resolves after its runtime callback', async () => {
		const wasmBuffer = new Uint8Array([0, 97, 115, 109]).buffer;
		const importScripts = vi.fn(() => {
			const module = (globalThis as typeof globalThis & {
				Module: { onRuntimeInitialized: () => void; wasmBinary: ArrayBuffer };
			}).Module;
			expect(module.wasmBinary).toEqual(wasmBuffer);
			module.onRuntimeInitialized();
		});
		vi.stubGlobal('window', {});
		vi.stubGlobal('importScripts', importScripts);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({ ok: true, arrayBuffer: async () => wasmBuffer })),
		);

		const loader = new BrowserBergamotModuleLoader();
		const result = await loader.load();

		expect(result).toBeDefined();
		expect(importScripts).toHaveBeenCalledWith(
			expect.stringContaining('/src/translators/Bergamot/build/bergamot-translator-worker.js'),
		);
	});
});

describe('NodeBergamotModuleLoader', () => {
	test('passes preloaded wasm bytes to the generated Emscripten glue', async () => {
		const loader = new NodeBergamotModuleLoader();
		const module = await loader.load();

		expect(module.wasmBinary).toBeInstanceOf(ArrayBuffer);
		expect(module.wasmBinary.byteLength).toBeGreaterThan(0);
		expect(module.calledRun).toBe(true);
	});
});