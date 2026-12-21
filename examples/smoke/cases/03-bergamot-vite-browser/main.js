import wasmUrl from '@anylang/bergamot-wasm/wasm?url';
import { BergamotTranslator } from 'anylang/esm/translators/Bergamot';
import { WorkerBergamotEngine } from 'anylang/esm/translators/Bergamot/browser';
import BergamotWorker from 'anylang/esm/translators/Bergamot/engine/worker/bergamot.worker.js?worker';

const translator = new BergamotTranslator({
	engine: new WorkerBergamotEngine({
		createWorker: () => new BergamotWorker(),
	}),
	engineOptions: { wasmUrl },
});

translator
	.translate('Hello world', 'en', 'ru')
	.then((result) => {
		window.__SMOKE_RESULT__ = { ok: true, result };
	})
	.catch((error) => {
		window.__SMOKE_RESULT__ = { ok: false, error: String(error) };
	})
	.finally(() => translator.dispose());
