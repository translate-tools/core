const assert = require('node:assert/strict');
const { BergamotNodeTranslator } = require('anylang/translators/Bergamot/node');

async function main() {
	const translator = new BergamotNodeTranslator();

	try {
		const translated = await translator.translate('Hello world', 'en', 'ru');
		console.log('Node worker (CJS) translated:', translated);
		assert.match(translated.toLowerCase(), /привет|здравствуй|мир/);
	} finally {
		await translator.dispose();
	}
}

main();