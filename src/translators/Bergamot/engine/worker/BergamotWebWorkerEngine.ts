import { TranslationDirection } from '../../types';

import {
	BergamotEngineOptions,
	BergamotLoadTranslationModelsOptions,
	BergamotModelLoadRequest,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	IBergamotEngine,
} from '../types';
import {
	createBergamotWorkerEngine,
	DEFAULT_WORKER_TIMEOUT_MS,
} from './bergamotWorkerEngine';

export type BergamotWebWorkerEngineOptions = {
	/**
	 * When `true`, transfers model `ArrayBuffer`s to the worker zero-copy using
	 * `Comlink.transfer(...)` — which DETACHES them on the calling thread at RPC
	 * dispatch time, before the worker confirms anything. Every transferred
	 * buffer becomes zero-length immediately: never reuse a buffers object
	 * across loads or share it with caches/persistence once this is enabled.
	 * Defaults to `false` (structured clone, safe for shared/cached buffers).
	 */
	transferBuffers?: boolean;

	/**
	 * Maximum duration of a single worker RPC call in milliseconds. On timeout
	 * the worker is terminated and the call rejects. Set 0 to disable.
	 * Defaults to 120_000.
	 */
	timeoutMs?: number;
};

/**
 * Browser Web Worker implementation of `IBergamotEngine` powered by Comlink.
 *
 * Lazily spawns the Web Worker on `initialize()` so constructing the engine
 * (or `BergamotTranslator`) has zero upfront cost. All CPU-intensive WASM
 * initialization, model loading, and translation execute off the main thread.
 *
 * The worker factory is the first constructor argument — bundlers must
 * resolve the worker entry themselves. Example (Vite / Webpack 5):
 * ```ts
 * new BergamotWebWorkerEngine(() =>
 *   new Worker(
 *     new URL(
 *       'anylang/esm/translators/Bergamot/engine/worker/bergamot.web-worker.js',
 *       import.meta.url,
 *     ),
 *     { type: 'module' },
 *   ),
 * );
 * ```
 */
const spawnBrowserWorker = (factory: () => Worker): Worker => {
	const candidate: unknown = factory;

	if (typeof candidate !== 'function') {
		throw new Error('requires a createWorker factory function');
	}

	return factory();
};

const watchBrowserFailures = (
	worker: Worker,
	fail: (error: Error) => void,
): (() => void) => {
	const onError = (event: ErrorEvent): void => {
		fail(new Error(`Bergamot worker error: ${event.message || 'unknown error'}`));
	};

	const onMessageError = (): void => {
		fail(new Error('Bergamot worker message error: failed to deserialize message'));
	};

	worker.addEventListener('error', onError);
	worker.addEventListener('messageerror', onMessageError);

	return () => {
		worker.removeEventListener('error', onError);
		worker.removeEventListener('messageerror', onMessageError);
	};
};

export class BergamotWebWorkerEngine implements IBergamotEngine {
	private readonly engine: IBergamotEngine;

	constructor(
		createWorker: () => Worker,
		options: BergamotWebWorkerEngineOptions = {},
	) {
		this.engine = createBergamotWorkerEngine<Worker>({
			engineName: 'BergamotWebWorkerEngine',
			timeoutMs: options.timeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS,
			transferBuffers: options.transferBuffers,
			spawnWorker: () => spawnBrowserWorker(createWorker),
			watchFailures: watchBrowserFailures,
			terminateWorker: (worker) => {
				worker.terminate();
				return Promise.resolve();
			},
		});
	}

	public initialize(options?: BergamotEngineOptions): Promise<void> {
		return this.engine.initialize(options);
	}

	public hasTranslationModel(direction: TranslationDirection): Promise<boolean> {
		return this.engine.hasTranslationModel(direction);
	}

	public loadTranslationModels(
		requests: readonly BergamotModelLoadRequest[],
		options?: BergamotLoadTranslationModelsOptions,
	): Promise<void> {
		return this.engine.loadTranslationModels(requests, options);
	}

	public freeTranslationModels(
		directions: readonly TranslationDirection[],
	): Promise<void> {
		return this.engine.freeTranslationModels(directions);
	}

	public translate(
		request: BergamotTranslateRequest,
	): Promise<BergamotTranslateResult[]> {
		return this.engine.translate(request);
	}

	public dispose(): Promise<void> {
		return this.engine.dispose();
	}
}
