import { BergamotEngine } from './BergamotEngine';
import { BergamotModule, BergamotModuleLoader } from './runtime/WasmModuleLoader';

describe('BergamotEngine', () => {
	test('constructs BlockingService with its cacheSize options object', async () => {
		const receivedOptions: Array<{ cacheSize: number }> = [];
		class MockBlockingService {
			constructor(options: { cacheSize: number }) {
				receivedOptions.push(options);
			}
		}

		const module = {
			BlockingService: MockBlockingService,
		} as unknown as BergamotModule;
		const loader: BergamotModuleLoader = {
			load: async () => module,
		};
		const engine = new BergamotEngine(loader, { cacheSize: 42 });

		await engine.initialize();

		expect(receivedOptions).toEqual([{ cacheSize: 42 }]);
	});

	test('looks up loaded models by language direction only', async () => {
		class MockAlignedMemory {
			constructor(private readonly byteLength: number) {}

			public getByteArrayView() {
				return new Uint8Array(this.byteLength);
			}

			public delete() {}
		}

		class MockResponses {
			public get() {
				return { getTranslatedText: () => 'bonjour' };
			}

			public delete() {}
		}

		class MockBlockingService {
			constructor(_options: { cacheSize: number }) {}

			public translate() {
				return new MockResponses();
			}
		}

		class MockVector {
			public push_back() {}

			public delete() {}
		}

		class MockTranslationModel {
			constructor(
				_config: string,
				_model: unknown,
				_shortlist: unknown,
				_vocabs: unknown,
				_qualityModel: unknown,
			) {}

			public delete() {}
		}

		class MockAlignedMemoryList {
			public push_back() {}
		}

		const module = {
			BlockingService: MockBlockingService,
			AlignedMemory: MockAlignedMemory,
			AlignedMemoryList: MockAlignedMemoryList,
			TranslationModel: MockTranslationModel,
			VectorString: MockVector,
			VectorResponseOptions: MockVector,
		} as unknown as BergamotModule;
		const loader: BergamotModuleLoader = { load: async () => module };
		const engine = new BergamotEngine(loader);
		const direction = { from: 'en', to: 'fr' };

		await engine.loadTranslationModel(direction, {
			model: new ArrayBuffer(4),
			shortlist: new ArrayBuffer(4),
			vocabs: [new ArrayBuffer(4)],
			qualityModel: null,
		});

		const registryModel = {
			...direction,
			files: {
				model: {
					name: 'model.bin',
					size: 4,
					expectedSha256Hash: 'hash',
				},
			},
		};
		const [response] = engine.translate({
			models: [registryModel],
			texts: [{ text: 'hello', html: false }],
		});

		expect(response.target.text).toBe('bonjour');
	});
});