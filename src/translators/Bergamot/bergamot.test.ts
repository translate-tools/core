import { BergamotTranslator } from '.';

describe('BergamotTranslator', () => {
	const translator = new BergamotTranslator();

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

	test('Translates a phrase from English to Russian', async () => {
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
});
