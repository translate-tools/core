import assert from 'node:assert/strict';

import {
	BergamotEngine,
	BergamotTranslator,
} from 'anylang/esm/translators/Bergamot/index.js';

const translator = new BergamotTranslator({
	engine: new BergamotEngine(),
});

try {
	const translated = await translator.translate('Hello world', 'en', 'ru');
	console.log('ESM translated:', translated);
	assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
} finally {
	await translator.dispose();
}
