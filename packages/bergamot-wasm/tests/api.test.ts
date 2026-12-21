import createBergamotModule, {
	type BergamotResponseOptions,
} from '../build/bergamot-translator-worker.js';

import {
	cloneBuffers,
	disposeShared,
	loadRawModel,
	readWasmBytes,
	sharedResources,
	TIMEOUT_MODEL_BOOT_MS,
	TIMEOUT_MODULE_INSTANTIATION_MS,
} from './shared.js';

afterAll(disposeShared);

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
			print: () => {},
			printErr: () => {},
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

		expect(() =>
			loadRawModel(wasm, cloneBuffers(buffers), 'beam-size: [\nnormalize: ]]\n'),
		).toThrow();
	}, TIMEOUT_MODEL_BOOT_MS);
});