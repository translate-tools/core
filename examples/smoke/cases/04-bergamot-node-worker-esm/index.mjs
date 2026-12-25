import assert from 'node:assert/strict';

import { BergamotNodeTranslator } from 'anylang/esm/translators/Bergamot/node.js';

const translator = new BergamotNodeTranslator();

try {
	const translated = await translator.translate('Hello world', 'en', 'ru');
	console.log('Node worker (ESM) translated:', translated);
	assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
} finally {
	await translator.dispose();
}