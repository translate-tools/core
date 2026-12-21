const assert = require('node:assert/strict');
const {
	BergamotModelRouter,
	BergamotTranslator,
	RegistryBergamotModelProvider,
} = require('anylang/translators/Bergamot');
const { NodeWorkerBergamotEngine } = require('anylang/translators/Bergamot/engine/worker/NodeWorkerBergamotEngine');
const {
	DEFAULT_BERGAMOT_REGISTRY_URL,
	LegacyBergamotRegistryProvider,
} = require('anylang/translators/Bergamot/model/registry/LegacyBergamotRegistryProvider');
const { basicFetcher } = require('anylang/utils/fetcher/basicFetcher');

async function main() {
	const translator = new BergamotTranslator({
		engine: new NodeWorkerBergamotEngine(),
		modelProvider: new RegistryBergamotModelProvider({
			registryProvider: new LegacyBergamotRegistryProvider({
				registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
				fetcher: basicFetcher,
			}),
			fetcher: basicFetcher,
		}),
		router: new BergamotModelRouter({ pivotLanguage: 'en' }),
	});

	try {
		const translated = await translator.translate('Hello world', 'en', 'ru');
		console.log('Node worker (CJS) translated:', translated);
		assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
	} finally {
		await translator.dispose();
	}
}

main();