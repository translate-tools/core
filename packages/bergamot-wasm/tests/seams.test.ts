import createBergamotModule, { type BergamotEmscriptenModule } from '../build/bergamot-translator-worker.js';

import { readWasmBytes, TIMEOUT_MODULE_INSTANTIATION_MS } from './shared.js';

// Isolated in its own file: vitest runs files in separate workers, so an
// abort here cannot poison other suites. Strict — any deviation fails loudly.
describe('loader seams', () => {
	test('instantiateWasm replaces instantiation via the instance/module callback', async () => {
		const wasmBytes = await readWasmBytes();

		// The glue passes receiveInstance over directly and expects the
		// WebAssembly.Instance object (it reads instance.exports itself).
		const wasm = await new Promise<BergamotEmscriptenModule>((resolveFactory, rejectFactory) => {
			void createBergamotModule({
				instantiateWasm: (imports, successCallback) => {
					void WebAssembly.instantiate(wasmBytes, imports).then(
						(result) => {
							try {
								successCallback(result.instance, result.module);
							} catch (callbackError) {
								rejectFactory(callbackError);
							}
						},
						rejectFactory,
					);
					return {};
				},
			}).then(resolveFactory, rejectFactory);
		});

		const input = new wasm.VectorString();
		onTestFinished(() => input.delete());
		input.push_back('ping');

		expect(input.size()).toBe(1);
	}, TIMEOUT_MODULE_INSTANTIATION_MS);
});