import { Worker } from 'node:worker_threads';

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
	getErrorMessage,
} from './bergamotWorkerEngine';
import { nodeEndpoint } from './nodeEndpoint';

export type BergamotNodeWorkerEngineOptions = {
	/**
	 * Factory that spawns the worker thread. Defaults to spawning the
	 * `bergamot.node-worker.js` sibling of this module.
	 *
	 * Inject to customize the spawn, e.g. to record workers in tests or to
	 * point at a TypeScript entry compiled on the fly inside the thread.
	 */
	createWorker?: () => Worker;

	/**
	 * Maximum duration of a single worker RPC call in milliseconds. On timeout
	 * the worker is terminated and the call rejects. Set 0 to disable.
	 * Defaults to 120_000.
	 */
	timeoutMs?: number;
};

const resolveDefaultWorkerFile = (): URL =>
	new URL('./bergamot.node-worker.js', import.meta.url);

/**
 * Node.js `worker_threads` implementation of `IBergamotEngine`: runs a single
 * `BergamotEngine` + WASM instance in one worker thread, bridged over Comlink.
 *
 * The Node twin of the browser `BergamotWebWorkerEngine` — same lazy spawn, same
 * pass-through calls — so `BergamotTranslator` consumes it unchanged while all
 * CPU-heavy WASM work runs off the main thread. Higher-level parallelism
 * (several threads, route-to-thread assignment) is a manager concern above
 * this unit.
 *
 * Node-only: import via the `Bergamot/node` namespace
 * (`anylang/translators/Bergamot/node`) — the browser-facing barrel
 * intentionally does not re-export it. The spawned worker keeps the process
 * event loop alive until `dispose()` is called.
 */
const spawnNodeWorker = (factory: (() => Worker) | undefined): Worker => {
	const candidate: unknown = factory;

	if (candidate !== undefined && typeof candidate !== 'function') {
		throw new Error('createWorker option must be a function');
	}

	return factory ? factory() : new Worker(resolveDefaultWorkerFile());
};

const watchNodeFailures = (
	worker: Worker,
	fail: (error: Error) => void,
): (() => void) => {
	const onError = (cause: unknown): void => {
		fail(new Error(`Bergamot node worker error: ${getErrorMessage(cause)}`));
	};

	const onMessageError = (cause: unknown): void => {
		fail(new Error(`Bergamot node worker message error: ${getErrorMessage(cause)}`));
	};

	const onExit = (code: number): void => {
		fail(new Error(`Bergamot node worker exited unexpectedly with code ${code}`));
	};

	worker.on('error', onError);
	worker.on('messageerror', onMessageError);
	worker.on('exit', onExit);

	return () => {
		worker.off('error', onError);
		worker.off('messageerror', onMessageError);
		worker.off('exit', onExit);
	};
};

export class BergamotNodeWorkerEngine implements IBergamotEngine {
	private readonly engine: IBergamotEngine;

	constructor(options: BergamotNodeWorkerEngineOptions = {}) {
		this.engine = createBergamotWorkerEngine<Worker>({
			engineName: 'BergamotNodeWorkerEngine',
			timeoutMs: options.timeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS,
			spawnWorker: () => spawnNodeWorker(options.createWorker),
			endpoint: nodeEndpoint,
			watchFailures: watchNodeFailures,
			terminateWorker: (worker) => worker.terminate().then(() => undefined),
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
