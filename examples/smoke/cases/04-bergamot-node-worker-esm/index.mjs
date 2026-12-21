import assert from 'node:assert/strict';

import { BergamotTranslator } from 'anylang/esm/translators/Bergamot/index.js';
import { NodeWorkerBergamotEngine } from 'anylang/esm/translators/Bergamot/node.js';

const translator = new BergamotTranslator({
	engine: new NodeWorkerBergamotEngine(),
});

try {
	const translated = await translator.translate('Hello world', 'en', 'ru');
	console.log('Node worker (ESM) translated:', translated);
	assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
} finally {
	await translator.dispose();
}