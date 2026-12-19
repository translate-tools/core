const assert = require('node:assert/strict');
const {
	BergamotEngine,
	BergamotModelRouter,
	BergamotTranslator,
	DEFAULT_BERGAMOT_REGISTRY_URL,
	RegistryBergamotModelProvider,
} = require('anylang/translators/Bergamot');
const { basicFetcher } = require('anylang/utils/fetcher/basicFetcher');

async function main() {
	const translator = new BergamotTranslator({
		engine: new BergamotEngine(),
		modelProvider: new RegistryBergamotModelProvider({
			registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
			fetcher: basicFetcher,
		}),
		router: new BergamotModelRouter({ pivotLanguage: 'en' }),
	});

	try {
		const translated = await translator.translate('Hello world', 'en', 'ru');
		console.log('CJS translated:', translated);
		assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
	} finally {
		await translator.dispose();
	}
}

main();
