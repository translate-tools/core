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
	constructor(worker: Worker, options: BrowserBergamotTranslatorOptions = {}) {
		const { wasmUrl, wasmBinary, workerOptions, ...translatorOptions } = options;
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

		super(new WorkerBergamotEngine(() => worker, workerOptions), {
			...translatorOptions,
			modelProvider,
			engineOptions,
		});
	}
}
