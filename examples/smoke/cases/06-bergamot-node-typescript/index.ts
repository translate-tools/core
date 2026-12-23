import { BergamotNodeTranslator } from 'anylang/translators/Bergamot/node';

const translator = new BergamotNodeTranslator();

try {
	console.log(await translator.translate('Hello world', 'en', 'ru'));
} finally {
	await translator.dispose();
}
