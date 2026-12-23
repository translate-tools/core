import { BergamotTranslator, BergamotTranslatorOptions } from './BergamotTranslator';
import { BergamotEngineOptions } from './engine/types';
import {
	WorkerBergamotEngine,
	WorkerBergamotEngineOptions,
} from './engine/worker/WorkerBergamotEngine';
import { CachedBergamotModelProvider } from './model/CachedBergamotModelProvider';
import { RegistryBergamotModelProvider } from './model/registry/RegistryBergamotModelProvider';
import { MemoryModelStorage } from './model/storage/MemoryModelStorage';

export type BrowserBergamotTranslatorOptions = BergamotTranslatorOptions & {
	/** Worker override; defaults to the bundled worker entry. */
	worker?: Worker;

	/** Bundler-resolved WASM asset forwarding. */
	wasmUrl?: string;

	/** Preloaded WASM bytes forwarding. */
	wasmBinary?: ArrayBuffer | Uint8Array;

	/** Worker transport options. */
	workerOptions?: WorkerBergamotEngineOptions;
};

/**
 * Ready-to-use browser translator: Web Worker engine and a memory-cached
 * registry model provider.
 */
export class BrowserBergamotTranslator extends BergamotTranslator {
	constructor(options: BrowserBergamotTranslatorOptions = {}) {
		const { worker, wasmUrl, wasmBinary, workerOptions, ...translatorOptions } =
			options;
		const modelProvider =
			translatorOptions.modelProvider ??
			new CachedBergamotModelProvider(
				new RegistryBergamotModelProvider(),
				new MemoryModelStorage(),
			);
		const engineOptions: BergamotEngineOptions = {
			...translatorOptions.engineOptions,
			...(wasmUrl === undefined ? {} : { wasmUrl }),
			...(wasmBinary === undefined ? {} : { wasmBinary }),
		};
		const browserWorker =
			worker ??
			new Worker(new URL('./engine/worker/bergamot.worker.js', import.meta.url), {
				type: 'module',
			});

		super(new WorkerBergamotEngine(() => browserWorker, workerOptions), {
			...translatorOptions,
			modelProvider,
			engineOptions,
		});
	}
}
