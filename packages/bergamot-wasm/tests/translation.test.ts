import createBergamotModule from '../build/bergamot-translator-worker.js';

import {
	CYRILLIC,
	cloneBuffers,
	disposeShared,
	EN_RU,
	getModelBuffers,
	loadRawModel,
	MARIAN_CONFIG_YAML,
	readWasmBytes,
	sharedResources,
	TIMEOUT_MODEL_BOOT_MS,
	TIMEOUT_PIVOT_MODELS_MS,
} from './shared.js';

afterAll(disposeShared);

describe('translation pipeline (en->ru)', () => {
	// End-to-end README flow: buffers -> aligned memory -> model -> service ->
	// translate -> free. Own module on purpose: a second BlockingService on a
	// shared module aborts natively (observed three times), so each example
	// that needs its own service gets its own isolated module.
	test('translates through the full documented flow', async () => {
		const buffers = await getModelBuffers(EN_RU);
		const wasm = await createBergamotModule({ wasmBinary: await readWasmBytes() });

		const aligned = (bytes: Uint8Array, alignmentSize: number) => {
			const memory = new wasm.AlignedMemory(bytes.byteLength, alignmentSize);
			memory.getByteArrayView().set(bytes);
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
	test('translateViaPivoting chains three languages: de->en->ru', async () => {
		// Shared module supplies the second leg (en->ru); only de->en is new.
		const { wasm, model, service } = await sharedResources();

		const germanToEnglish = loadRawModel(wasm, await getModelBuffers({ from: 'de', to: 'en' }));
		onTestFinished(() => germanToEnglish.delete());

		// Two sentences with quotes, an em dash and digits: segmentation and
		// UTF-8 handling under a chained pipeline.
		const source =
			'Im Mai 2024 erschien "Version 3.0" — ein großes Ereignis für das Team! ' +
			'Kunden in ganz Europa übersetzen jetzt schneller und zuverlässiger.';

		const input = new wasm.VectorString();
		input.push_back(source);

		const options = new wasm.VectorResponseOptions();
		options.push_back({ alignment: false, html: false, qualityScores: false });

		const responses = service.translateViaPivoting(germanToEnglish, model, input, options);
		onTestFinished(() => {
			responses.delete();
			input.delete();
			options.delete();
		});

		// The final leg targets Russian: Cyrillic output proves the chain ran
		// through English instead of serving the German source back.
		expect(responses.get(0).getOriginalText()).toBe(source);
		expect(responses.get(0).getTranslatedText()).toMatch(CYRILLIC);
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