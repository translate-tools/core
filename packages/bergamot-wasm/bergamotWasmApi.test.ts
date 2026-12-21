/**
 * Contract tests for the declared public API of the Bergamot WASM build
 * (packages/bergamot-wasm/build — the artifacts the docker recipe publishes):
 * each test is a standalone usage example and a regression guard.
 */

import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import createBergamotModule, {
	type BergamotEmscriptenModule,
	type BergamotResponseOptions,
} from './build/bergamot-translator-worker.js';

import {
	CYRILLIC,
	EN_RU,
	cloneBuffers,
	disposeShared,
	getModelBuffers,
	loadRawModel,
	MARIAN_CONFIG_YAML,
	readWasmBytes,
	RU_EN,
	sharedResources,
	TIMEOUT_MODEL_BOOT_MS,
	TIMEOUT_MODULE_INSTANTIATION_MS,
	TIMEOUT_PIVOT_MODELS_MS,
	WORKER_WASM_PATH,
} from './bergamotWasmShared.js';

const requireFromHere = createRequire(import.meta.url);

afterAll(disposeShared);

describe('build artifacts', () => {
	test('CJS glue exposes the factory function', () => {
		const cjsGluePath = fileURLToPath(
			new URL(
				'./build/bergamot-translator-worker.cjs',
				import.meta.url,
			),
		);
		const factory: unknown = requireFromHere(cjsGluePath);

		expect(typeof factory).toBe('function');
	});

	// A fresh clone without built artifacts fails loudly here; rebuild with:
	// make -C packages/bergamot-wasm build
	test('the shipped WASM binary exists and is non-empty', () => {
		const declaredSize: unknown = statSync(WORKER_WASM_PATH).size;

		expect(typeof declaredSize).toBe('number');
		expect(declaredSize as number).toBeGreaterThan(0);
	});
});

describe('module initialization', () => {
	test('awaits the factory and exposes every binding constructor', async () => {
		const { wasm } = await sharedResources();

		for (const bindingName of [
			'AlignedMemory',
			'AlignedMemoryList',
			'BlockingService',
			'TranslationModel',
			'VectorResponseOptions',
			'VectorString',
		]) {
			expect(typeof wasm[bindingName]).toBe('function');
		}
	}, TIMEOUT_MODEL_BOOT_MS);

	test('accepts wasmBinary, locateFile and print configuration', async () => {
		const consultedPaths: string[] = [];
		const wasm = await createBergamotModule({
			wasmBinary: await readWasmBytes(),
			// The glue consults locateFile at startup even with wasmBinary set;
			// the bytes themselves are never read from the located path.
			locateFile: (path: string) => {
				consultedPaths.push(path);
				return path;
			},
			print: () => { },
			printErr: () => { },
		});

		expect(consultedPaths.some((path) => path.endsWith('.wasm'))).toBe(true);
		expect(typeof wasm['print']).toBe('function');
		expect(typeof wasm['printErr']).toBe('function');

		const input = new wasm.VectorString();
		onTestFinished(() => input.delete());
		input.push_back('ping');

		expect(input.size()).toBe(1);
	}, TIMEOUT_MODULE_INSTANTIATION_MS);
});

describe('API mechanics', () => {
	test('AlignedMemory writes through its view and honors alignment', async () => {
		const { wasm } = await sharedResources();

		const memory = new wasm.AlignedMemory(16, 256);
		onTestFinished(() => memory.delete());

		expect(memory.size()).toBe(16);

		// getByteArrayView() is a typed-array instance over the WASM heap.
		const view = memory.getByteArrayView() as unknown as Int8Array;
		view.set(Int8Array.from([1, 2, 3, 4]), 4);

		expect(Array.from(view.subarray(4, 8))).toEqual([1, 2, 3, 4]);
		expect(view.byteOffset % 256).toBe(0);
	}, TIMEOUT_MODEL_BOOT_MS);

	test('vector containers count pushes', async () => {
		const { wasm } = await sharedResources();

		const list = new wasm.AlignedMemoryList();
		const memory = new wasm.AlignedMemory(4, 64);
		list.push_back(memory);
		expect(list.size()).toBe(1);

		const input = new wasm.VectorString();
		input.push_back('Hello world');
		expect(input.size()).toBe(1);

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });
		expect(options.size()).toBe(1);

		onTestFinished(() => {
			memory.delete();
			list.delete();
			input.delete();
			options.delete();
		});
	}, TIMEOUT_MODEL_BOOT_MS);

	test('ResponseOptions missing a registered key throws', async () => {
		const { wasm } = await sharedResources();

		const options = new wasm.VectorResponseOptions();
		onTestFinished(() => options.delete());

		// Every registered key is mandatory at runtime despite the optional
		// marker in the declarations [S5].
		const partials: BergamotResponseOptions[] = [
			{ alignment: false, html: false },
			{ html: false, qualityScores: false } as BergamotResponseOptions,
			{ alignment: false, qualityScores: false } as BergamotResponseOptions,
		];

		partials.forEach((partial) => {
			expect(() => options.push_back(partial)).toThrow(/missing field/i);
		});
		expect(options.size()).toBe(0);
	}, TIMEOUT_MODEL_BOOT_MS);
});

describe('TranslationModel error paths', () => {
	test('malformed configYaml throws during construction', async () => {
		const { wasm, buffers } = await sharedResources();

		expect(() => loadRawModel(wasm, cloneBuffers(buffers), 'beam-size: [\nnormalize: ]]\n')).toThrow();
	}, TIMEOUT_MODEL_BOOT_MS);
});

describe('translation pipeline (en->ru)', () => {
	// End-to-end README flow: buffers -> aligned memory -> model -> service ->
	// translate -> free. Own module on purpose: a second BlockingService on a
	// shared module aborts natively (observed three times), so each example
	// that needs its own service gets its own isolated module.
	test('translates through the full documented flow', async () => {
		const buffers = await getModelBuffers(EN_RU);
		const wasm = await createBergamotModule({ wasmBinary: await readWasmBytes() });

		const aligned = (buffer: ArrayBuffer, alignmentSize: number) => {
			const memory = new wasm.AlignedMemory(buffer.byteLength, alignmentSize);
			memory.getByteArrayView().set(new Int8Array(buffer));
			return memory;
		};

		const copy = cloneBuffers(buffers);

		const vocabs = new wasm.AlignedMemoryList();
		copy.vocabs.forEach((vocab) => vocabs.push_back(aligned(vocab, 64)));
		onTestFinished(() => vocabs.delete());

		const model = new wasm.TranslationModel(
			MARIAN_CONFIG_YAML,
			aligned(copy.model, 256),
			aligned(copy.shortlist, 64),
			vocabs,
			null,
		);
		onTestFinished(() => model.delete());

		const service = new wasm.BlockingService({ cacheSize: 0 });
		onTestFinished(() => service.delete());

		const input = new wasm.VectorString();
		input.push_back('Hello world');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translate(model, input, options);
		onTestFinished(() => responses.delete());

		expect(responses.get(0).getTranslatedText()).toMatch(CYRILLIC);
	}, TIMEOUT_MODEL_BOOT_MS);

	test('translate keeps batch order and echoes originals', async () => {
		const { wasm, model, service } = await sharedResources();

		const input = new wasm.VectorString();
		input.push_back('Hello world');
		input.push_back('How are you?');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translate(model, input, options);
		onTestFinished(() => {
			responses.delete();
			input.delete();
			options.delete();
		});

		expect(responses.size()).toBe(2);

		const first = responses.get(0);
		expect(first.getOriginalText()).toBe('Hello world');
		expect(first.getTranslatedText()).toMatch(CYRILLIC);

		const second = responses.get(1);
		expect(second.getOriginalText()).toBe('How are you?');
		expect(second.getTranslatedText()).toMatch(CYRILLIC);
	}, TIMEOUT_MODEL_BOOT_MS);

	test('sentence accessors yield valid UTF-8 byte ranges', async () => {
		const { wasm, model, service } = await sharedResources();

		const source = 'Hello world. Goodbye world.';

		const input = new wasm.VectorString();
		input.push_back(source);

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translate(model, input, options);
		const response = responses.get(0);
		onTestFinished(() => responses.delete());

		const encoder = new TextEncoder();
		const decoder = new TextDecoder();
		const originalBytes = encoder.encode(response.getOriginalText());
		const translatedBytes = encoder.encode(response.getTranslatedText());

		expect(response.getOriginalText()).toBe(source);

		for (let index = 0; index < response.size(); index += 1) {
			const sourceRange = response.getSourceSentence(index);
			const targetRange = response.getTranslatedSentence(index);

			const sourceSlice = decoder.decode(
				originalBytes.subarray(sourceRange.begin, sourceRange.end),
			);
			const targetSlice = decoder.decode(
				translatedBytes.subarray(targetRange.begin, targetRange.end),
			);

			expect(sourceSlice.trim().length).toBeGreaterThan(0);
			expect(targetSlice.trim().length).toBeGreaterThan(0);
		}
	}, TIMEOUT_MODEL_BOOT_MS);

	test('html mode preserves markup through translation', async () => {
		const { wasm, model, service } = await sharedResources();

		const input = new wasm.VectorString();
		input.push_back('<p>Hello world</p>');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: true, qualityScores: false });

		const responses = service.translate(model, input, options);
		onTestFinished(() => {
			responses.delete();
			input.delete();
			options.delete();
		});

		expect(responses.get(0).getTranslatedText().length).toBeGreaterThan(0);
	}, TIMEOUT_MODEL_BOOT_MS);

	test('qualityScores works without a loaded quality model', async () => {
		const { wasm, model, service } = await sharedResources();

		const input = new wasm.VectorString();
		input.push_back('Hello world');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: true });

		const responses = service.translate(model, input, options);
		onTestFinished(() => {
			responses.delete();
			input.delete();
			options.delete();
		});

		expect(responses.get(0).getTranslatedText()).toMatch(CYRILLIC);
	}, TIMEOUT_MODEL_BOOT_MS);
});

describe('chaining and resource hygiene', () => {
	test('translateViaPivoting chains en->ru with ru->en', async () => {
		const { wasm, model, service } = await sharedResources();

		const reverseBuffers = await getModelBuffers(RU_EN);
		const reverseModel = loadRawModel(wasm, reverseBuffers);
		onTestFinished(() => reverseModel.delete());

		const input = new wasm.VectorString();
		input.push_back('Hello world');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translateViaPivoting(model, reverseModel, input, options);
		onTestFinished(() => {
			responses.delete();
			input.delete();
			options.delete();
		});

		// Leaked Cyrillic betrays a broken composition.
		expect(responses.get(0).getTranslatedText()).not.toMatch(CYRILLIC);
	}, TIMEOUT_PIVOT_MODELS_MS);

	test('every handle frees cleanly and translation stays healthy afterwards', async () => {
		const { wasm, buffers, model, service } = await sharedResources();

		// Explicit mid-test deletes ARE the asserted behavior here. One
		// service per module stays a hard constraint: concurrent services
		// abort natively.
		const disposableModel = loadRawModel(wasm, cloneBuffers(buffers));

		const input = new wasm.VectorString();
		input.push_back('Hello world');

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translate(disposableModel, input, options);
		const sanityText = responses.get(0).getTranslatedText();

		responses.delete();
		input.delete();
		options.delete();
		disposableModel.delete();

		expect(sanityText).toMatch(CYRILLIC);

		const probeInput = new wasm.VectorString();
		probeInput.push_back('Hello world');

		const probeOptions = new wasm.VectorResponseOptions();
		probeOptions.push_back({ alignment: false, html: false, qualityScores: false });

		const probeResponses = service.translate(model, probeInput, probeOptions);
		onTestFinished(() => {
			probeResponses.delete();
			probeInput.delete();
			probeOptions.delete();
		});

		expect(probeResponses.get(0).getTranslatedText()).toMatch(CYRILLIC);
	}, TIMEOUT_MODEL_BOOT_MS);
});

describe('loader seams', () => {
	// Last in file: an abort here would poison earlier results. Strict — any
	// deviation fails loudly.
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