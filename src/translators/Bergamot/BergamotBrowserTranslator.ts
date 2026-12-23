import { BergamotTranslator, BergamotTranslatorOptions } from './BergamotTranslator';
import { BergamotEngineOptions } from './engine/types';
import {
	BergamotWebWorkerEngine,
	BergamotWebWorkerEngineOptions,
} from './engine/worker/BergamotWebWorkerEngine';

export type BergamotBrowserTranslatorOptions = BergamotTranslatorOptions & {
	/** Worker override; defaults to the bundled worker entry. */
	worker?: Worker;

	/** Bundler-resolved WASM asset forwarding. */
	wasmUrl?: string;

	/** Preloaded WASM bytes forwarding. */
	wasmBinary?: ArrayBuffer | Uint8Array;

	/** Worker transport options. */
	workerOptions?: BergamotWebWorkerEngineOptions;
};

/**
 * Ready-to-use browser translator: Web Worker engine and a memory-cached
 * registry model provider. Pass `modelStorage` to persist models, for example
 * `new BergamotIndexedDBModelStorage('my-app-translations')`.
 */
export class BergamotBrowserTranslator extends BergamotTranslator {
	constructor(options: BergamotBrowserTranslatorOptions = {}) {
		const { worker, wasmUrl, wasmBinary, workerOptions, ...translatorOptions } =
			options;
		const engineOptions: BergamotEngineOptions = {
			...translatorOptions.engineOptions,
			...(wasmUrl === undefined ? {} : { wasmUrl }),
			...(wasmBinary === undefined ? {} : { wasmBinary }),
		};
		const browserWorker =
			worker ??
			new Worker(
				new URL('./engine/worker/bergamot.web-worker.js', import.meta.url),
				{
					type: 'module',
				},
			);

		super(new BergamotWebWorkerEngine(() => browserWorker, workerOptions), {
			...translatorOptions,
			engineOptions,
		});
	}
}
