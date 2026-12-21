const assert = require('node:assert/strict');
const { BergamotEngine, BergamotTranslator } = require('anylang/translators/Bergamot');

async function main() {
	const translator = new BergamotTranslator({
		engine: new BergamotEngine(),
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
