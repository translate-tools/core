import assert from 'node:assert/strict';

import {
	BergamotEngine,
	BergamotModelRouter,
	BergamotTranslator,
	DEFAULT_BERGAMOT_REGISTRY_URL,
	RegistryBergamotModelProvider,
} from 'anylang/esm/translators/Bergamot/index.js';
import { basicFetcher } from 'anylang/esm/utils/fetcher/basicFetcher.js';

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
	console.log('ESM translated:', translated);
	assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
} finally {
	await translator.dispose();
}
