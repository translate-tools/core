import assert from 'node:assert/strict';

import {
	BergamotModelRouter,
	BergamotTranslator,
	RegistryBergamotModelProvider,
} from 'anylang/esm/translators/Bergamot/index.js';
import { NodeWorkerBergamotEngine } from 'anylang/esm/translators/Bergamot/engine/worker/NodeWorkerBergamotEngine.js';
import {
	DEFAULT_BERGAMOT_REGISTRY_URL,
	LegacyBergamotRegistryProvider,
} from 'anylang/esm/translators/Bergamot/model/registry/LegacyBergamotRegistryProvider.js';
import { basicFetcher } from 'anylang/esm/utils/fetcher/basicFetcher.js';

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
	console.log('Node worker (ESM) translated:', translated);
	assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
} finally {
	await translator.dispose();
}