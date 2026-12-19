import {
	BergamotModelRouter,
	BergamotTranslator,
	DEFAULT_BERGAMOT_REGISTRY_URL,
	RegistryBergamotModelProvider,
	WorkerBergamotEngine,
} from 'anylang/esm/translators/Bergamot';
import wasmUrl from 'anylang/esm/translators/Bergamot/build/bergamot-translator-worker.wasm?url';
import BergamotWorker from 'anylang/esm/translators/Bergamot/src/engine/worker/bergamot.worker.js?worker';
import { basicFetcher } from 'anylang/esm/utils/fetcher/basicFetcher';

const translator = new BergamotTranslator({
	engine: new WorkerBergamotEngine({
		createWorker: () => new BergamotWorker(),
	}),
	modelProvider: new RegistryBergamotModelProvider({
		registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
		fetcher: basicFetcher,
	}),
	router: new BergamotModelRouter({ pivotLanguage: 'en' }),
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
