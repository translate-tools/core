import {
	BergamotModelRouter,
	BergamotTranslator,
	CachedBergamotModelProvider,
	IBergamotModelProvider,
	IBergamotModelStorage,
	LanguagesDirection,
	ModelBuffers,
} from '.';
import {
	createCachedTestBergamotTranslator,
	createOfflineTestBergamotTranslator,
} from './__tests__/testUtils';

describe('BergamotModelRouter', () => {
	const router = new BergamotModelRouter({ pivotLanguage: 'en' });
	const models: LanguagesDirection[] = [
		{ from: 'en', to: 'ru' },
		{ from: 'fr', to: 'en' },
	];

	test('Finds direct route when available', () => {
		expect(router.findRoute(models, { from: 'en', to: 'ru' })).toEqual([
			{ from: 'en', to: 'ru' },
		]);
	});

	test('Finds pivoted route through pivotLanguage when no direct model exists', () => {
		expect(router.findRoute(models, { from: 'fr', to: 'ru' })).toEqual([
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'ru' },
		]);
	});

	test('Returns null when no direct or pivoted route exists', () => {
		expect(router.findRoute(models, { from: 'de', to: 'ru' })).toBeNull();
	});
});

describe('CachedBergamotModelProvider', () => {
	test('Serves model from storage on cache hit without calling underlying provider', async () => {
		const fakeBuffers: ModelBuffers = {
			model: new ArrayBuffer(8),
			shortlist: new ArrayBuffer(4),
			vocabs: [new ArrayBuffer(2)],
			qualityModel: null,
			config: {},
		};

		const store = new Map<string, ModelBuffers>();
		const storage: IBergamotModelStorage = {
			list: async () =>
				Array.from(store.keys()).map((k) => JSON.parse(k) as LanguagesDirection),
			has: async (dir) => store.has(JSON.stringify(dir)),
			get: async (dir) => store.get(JSON.stringify(dir)) ?? null,
			set: async (dir, buffers) => {
				store.set(JSON.stringify(dir), buffers);
			},
			delete: async (dir) => {
				store.delete(JSON.stringify(dir));
			},
		};

		const getModelSpy = vi.fn(async () => fakeBuffers);
		const underlyingProvider: IBergamotModelProvider = {
			getAvailableModels: async () => [{ from: 'en', to: 'ru' }],
			getModel: getModelSpy,
		};

		const cachedProvider = new CachedBergamotModelProvider(
			underlyingProvider,
			storage,
		);

		// First call: cache miss -> downloads & writes to storage
		await cachedProvider.getModel({ from: 'en', to: 'ru' });
		expect(getModelSpy).toHaveBeenCalledTimes(1);

		// Second call: cache hit -> served from storage, zero calls to underlying provider
		await cachedProvider.getModel({ from: 'en', to: 'ru' });
		expect(getModelSpy).toHaveBeenCalledTimes(1);
	});
});

describe('BergamotTranslator', () => {
	const { translator } = createCachedTestBergamotTranslator();

	afterAll(async () => {
		await translator.dispose();
	});

	test('Static metadata conforms to Translator interface', () => {
		expect(BergamotTranslator.translatorName).toBe('BergamotTranslator');
		expect(BergamotTranslator.isRequiredKey()).toBe(false);
		expect(BergamotTranslator.isSupportedAutoFrom()).toBe(false);
		expect(BergamotTranslator.getSupportedLanguages()).toContain('en');
		expect(BergamotTranslator.getSupportedLanguages()).toContain('ru');
	});

	test('Translates a phrase from English to Russian (with persistent disk cache)', async () => {
		const translation = await translator.translate('Hello world', 'en', 'ru');

		expect(typeof translation).toBe('string');
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	}, 120_000);

	test('Translates a batch of phrases from English to Russian', async () => {
		const translations = await translator.translateBatch(
			['Hello world', 'Good morning'],
			'en',
			'ru',
		);

		expect(translations).toHaveLength(2);
		expect(translations[0]?.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		expect(translations[1]?.toLowerCase()).toMatch(/доброе|утро/);
	}, 120_000);

	test('Throws when requesting a direction with no available route', async () => {
		await expect(translator.translate('Hello', 'xx', 'yy')).rejects.toThrow(
			/No model route available/,
		);
	});
});

describe('Works completely offline from disk cache', () => {
	beforeAll(async () => {
		const { modelProvider } = createCachedTestBergamotTranslator();

		await modelProvider.getModel({ from: 'en', to: 'ru' });
	});

	test('Cached models can be used offline', async () => {
		const { translator: offlineTranslator } = createOfflineTestBergamotTranslator();

		try {
			expect(await offlineTranslator.canTranslate('en', 'ru')).toBe(true);
			expect(await offlineTranslator.canTranslate('xx', 'yy')).toBe(false);

			const translation = await offlineTranslator.translate(
				'Hello world',
				'en',
				'ru',
			);
			expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		} finally {
			await offlineTranslator.dispose();
		}
	}, 60_000);
});
