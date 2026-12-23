// Mirrors the README "custom setups" example: the worker and the WASM binary
// are passed explicitly instead of relying on bundler-resolved defaults.
import wasmUrl from '@anylang/bergamot-wasm/wasm?url';
import { BergamotBrowserTranslator } from 'anylang/esm/translators/Bergamot/browser';
import workerUrl from 'anylang/esm/translators/Bergamot/engine/worker/bergamot.web-worker.js?worker&url';

const translator = new BergamotBrowserTranslator({
	worker: new Worker(workerUrl, { type: 'module' }),
	wasmUrl,
});

translator
	.translate('Hello world', 'en', 'ru')
	.then((result) => {
		window.__SMOKE_RESULT__ = { ok: true, result, workerUrl, wasmUrl };
	})
	.catch((error) => {
		window.__SMOKE_RESULT__ = {
			ok: false,
			error: String(error),
			workerUrl,
			wasmUrl,
		};
	})
	.finally(() => translator.dispose());
