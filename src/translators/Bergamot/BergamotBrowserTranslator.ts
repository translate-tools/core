import { BergamotTranslator, BergamotTranslatorOptions } from './BergamotTranslator';
import { BergamotEngineOptions } from './engine/types';
import {
	BergamotWebWorkerEngine,
	BergamotWebWorkerEngineOptions,
} from './engine/worker/BergamotWebWorkerEngine';
import { BergamotCachedModelProvider } from './model/BergamotCachedModelProvider';
import { BergamotRegistryModelProvider } from './model/registry/BergamotRegistryModelProvider';
import { BergamotMemoryModelStorage } from './model/storage/BergamotMemoryModelStorage';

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
 * registry model provider.
 */
export class BergamotBrowserTranslator extends BergamotTranslator {
	constructor(options: BergamotBrowserTranslatorOptions = {}) {
		const { worker, wasmUrl, wasmBinary, workerOptions, ...translatorOptions } =
			options;
		const modelProvider =
			translatorOptions.modelProvider ??
			new BergamotCachedModelProvider(
				new BergamotRegistryModelProvider(),
				new BergamotMemoryModelStorage(),
			);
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
			modelProvider,
			engineOptions,
		});
	}
}
