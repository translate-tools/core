import { BergamotEngine, BergamotTranslator, IBergamotModelProvider } from '.';
import { downloadModelsInCache } from './__tests__/cache';
import {
	createCachedTestBergamotTranslator,
	createCachedTestModelProvider,
	createOfflineTestBergamotTranslator,
} from './__tests__/modelSources';

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'en', to: 'ja' },
		]),
	180_000,
);

describe('BergamotTranslator', () => {
	const { translator } = createCachedTestBergamotTranslator();

	afterAll(async () => {
		await translator.dispose();
	});

	test('Static metadata conforms to Translator interface', () => {
		expect(BergamotTranslator.translatorName).toBe('BergamotTranslator');
		expect(BergamotTranslator.isRequiredKey()).toBe(false);
		expect(BergamotTranslator.isSupportedAutoFrom()).toBe(false);
	});

	test('Reports available languages from the model provider', async () => {
		const modelProvider: IBergamotModelProvider = {
			getAvailableModels: async () => [
				{ from: 'en', to: 'ru' },
				{ from: 'tr', to: 'en' },
			],
			getModel: async () => {
				throw new Error('unused in this test');
			},
		};
		const languageTranslator = new BergamotTranslator(undefined, { modelProvider });

		expect(await languageTranslator.getAvailableLanguages()).toEqual([
			'en',
			'ru',
			'tr',
		]);
	});

	test('Uses the in-process BergamotEngine by default', async () => {
		const { modelProvider } = createCachedTestModelProvider();
		const defaultTranslator = new BergamotTranslator(undefined, { modelProvider });
		onTestFinished(() => defaultTranslator.dispose());

		const translation = await defaultTranslator.translate('Hello world', 'en', 'ru');

		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});

	test('Translates a phrase from English to Russian (with persistent disk cache)', async () => {
		const translation = await translator.translate('Hello world', 'en', 'ru');

		expect(typeof translation).toBe('string');
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});

	test('Translates a batch of phrases from English to Russian', async () => {
		const translations = await translator.translateBatch(
			['Hello world', 'Good morning'],
			'en',
			'ru',
		);

		expect(translations).toHaveLength(2);
		expect(translations[0]?.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		expect(translations[1]?.toLowerCase()).toMatch(/доброе|утро/);
	});

	test('Translates a batch of phrases from English to Japanese', async () => {
		const translations = await translator.translateBatch(
			['I am Anthony', 'How are you?'],
			'en',
			'ja',
		);

		expect(translations).toHaveLength(2);
		expect(translations[0]?.toLowerCase()).toMatch(/私/);
		expect(translations[1]?.toLowerCase()).toMatch(/お/);
	});

	test('Throws when requesting a direction with no available route', async () => {
		await expect(translator.translate('Hello', 'xx', 'yy')).rejects.toThrow(
			/No model route available/,
		);
	});
});

describe('Works completely offline from disk cache', () => {
	test('Cached models can be used offline', async () => {
		const { translator: offlineTranslator } = createOfflineTestBergamotTranslator();
		onTestFinished(() => offlineTranslator.dispose());

		expect(await offlineTranslator.canTranslate('en', 'ru')).toBe(true);
		expect(await offlineTranslator.canTranslate('xx', 'yy')).toBe(false);

		const translation = await offlineTranslator.translate('Hello world', 'en', 'ru');
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});
});

test('Translates HTML texts', async () => {
	const { modelProvider } = createCachedTestModelProvider();
	const t = new BergamotTranslator(new BergamotEngine(), { modelProvider, html: true });
	onTestFinished(() => t.dispose());

	await expect(
		t.translate('<p>Hello <b source="world">world</b></p>', 'en', 'ru'),
	).resolves.toSatisfy((v) => {
		expect(v).toMatch(/привет|здравствуй/i);
		expect(v).toMatch(/мир/);
		expect(v).toMatch(/source="world"/);
		return true;
	});
});
