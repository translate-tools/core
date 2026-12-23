import { BrowserBergamotTranslator } from 'anylang/esm/translators/Bergamot/browser';

const translator = new BrowserBergamotTranslator();

translator
	.translate('Hello world', 'en', 'ru')
	.then((result) => {
		window.__SMOKE_RESULT__ = { ok: true, result };
	})
	.catch((error) => {
		window.__SMOKE_RESULT__ = { ok: false, error: String(error) };
	})
	.finally(() => translator.dispose());
