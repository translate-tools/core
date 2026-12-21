import { Worker } from 'node:worker_threads';

import * as Comlink from 'comlink';

import { LanguagesDirection, ModelBuffers } from '../../types';

import {
	BergamotEngineOptions,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	IBergamotEngine,
} from '../types';
import { nodeEndpoint } from './nodeEndpoint';

export type NodeWorkerBergamotEngineOptions = {
	/**
	 * Factory that spawns the worker thread. Defaults to spawning the
	 * `bergamot.node-worker.js` sibling of this module.
	 *
	 * Inject to customize the spawn, e.g. to record workers in tests or to
	 * point at a TypeScript entry compiled on the fly inside the thread.
	 */
	createWorker?: () => Worker;
};

const resolveDefaultWorkerFile = (): URL =>
	new URL('./bergamot.node-worker.js', import.meta.url);

/**
 * Node.js `worker_threads` implementation of `IBergamotEngine`: runs a single
 * `BergamotEngine` + WASM instance in one worker thread, bridged over Comlink.
 *
 * The Node twin of the browser `WorkerBergamotEngine` — same lazy spawn, same
 * pass-through calls — so `BergamotTranslator` consumes it unchanged while all
 * CPU-heavy WASM work runs off the main thread. Higher-level parallelism
 * (several threads, route-to-thread assignment) is a manager concern above
 * this unit.
 *
 * Node-only: import via the deep path
 * `anylang/translators/Bergamot/engine/worker/NodeWorkerBergamotEngine` —
 * the browser-facing barrel intentionally does not re-export it. The spawned
 * worker keeps the process event loop alive until `dispose()` is called.
 */
export class NodeWorkerBergamotEngine implements IBergamotEngine {
	private readonly createWorker: (() => Worker) | undefined;

	private worker: Worker | null = null;
	private remoteEngine: Comlink.Remote<IBergamotEngine> | null = null;

	constructor(options: NodeWorkerBergamotEngineOptions = {}) {
		this.createWorker = options.createWorker;
	}

	public async initialize(options?: BergamotEngineOptions): Promise<void> {
		if (!this.worker || !this.remoteEngine) {
			const worker = this.createWorker
				? this.createWorker()
				: new Worker(resolveDefaultWorkerFile());

			this.worker = worker;
			this.remoteEngine = Comlink.wrap<IBergamotEngine>(nodeEndpoint(worker));
		}

		try {
			await this.remoteEngine.initialize(options);
		} catch (error) {
			await this.dispose();
			throw error;
		}
	}

	public hasTranslationModel(direction: LanguagesDirection): Promise<boolean> {
		return this.getRemoteEngine().hasTranslationModel(direction);
	}

	public loadTranslationModel(
		direction: LanguagesDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		return this.getRemoteEngine().loadTranslationModel(direction, buffers);
	}

	public freeTranslationModel(direction: LanguagesDirection): Promise<void> {
		return this.getRemoteEngine().freeTranslationModel(direction);
	}

	public translate(
		request: BergamotTranslateRequest,
	): Promise<BergamotTranslateResult[]> {
		return this.getRemoteEngine().translate(request);
	}

	public async dispose(): Promise<void> {
		const remote = this.remoteEngine;
		const worker = this.worker;

		this.remoteEngine = null;
		this.worker = null;

		if (remote) {
			try {
				await remote.dispose();
				remote[Comlink.releaseProxy]();
			} catch (error) {
				// The worker may already be dead or its engine failed to
				// dispose; terminating below reaps the thread either way.
				void error;
			}
		}

		if (worker) {
			await worker.terminate();
		}
	}

	private getRemoteEngine(): Comlink.Remote<IBergamotEngine> {
		if (!this.remoteEngine) {
			throw new Error(
				'NodeWorkerBergamotEngine is not initialized. Call initialize() first.',
			);
		}
		return this.remoteEngine;
	}
}
