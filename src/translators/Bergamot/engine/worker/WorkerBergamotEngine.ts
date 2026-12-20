import * as Comlink from 'comlink';

import { LanguagesDirection, ModelBuffers } from '../../types';

import {
	BergamotEngineOptions,
	BergamotTranslateRequest,
	BergamotTranslateResult,
	IBergamotEngine,
} from '../types';

export type WorkerBergamotEngineOptions = {
	/**
	 * Factory function called lazily on `initialize()` to spawn the Web Worker
	 * running `bergamot.worker.ts`.
	 *
	 * Example (Vite / Webpack 5):
	 * ```ts
	 * new WorkerBergamotEngine({
	 *   createWorker: () =>
	 *     new Worker(
	 *       new URL('anylang/esm/translators/Bergamot/engine/worker/bergamot.worker.js', import.meta.url),
	 *       { type: 'module' },
	 *     ),
	 * });
	 * ```
	 */
	createWorker: () => Worker;

	/**
	 * When `true`, transfers model `ArrayBuffer`s to the worker zero-copy using
	 * `Comlink.transfer(...)` — which DETACHES them on the calling thread at RPC
	 * dispatch time, before the worker confirms anything. Every transferred
	 * buffer becomes zero-length immediately: never reuse a buffers object
	 * across loads or share it with caches/persistence once this is enabled.
	 * Defaults to `false` (structured clone, safe for shared/cached buffers).
	 */
	transferBuffers?: boolean;
};

const collectTransferables = (buffers: ModelBuffers): Transferable[] => {
	const transferables: Transferable[] = [
		buffers.model,
		buffers.shortlist,
		...buffers.vocabs,
	];
	if (buffers.qualityModel) {
		transferables.push(buffers.qualityModel);
	}
	return transferables;
};

/**
 * Browser Web Worker implementation of `IBergamotEngine` powered by Comlink.
 *
 * Lazily spawns the Web Worker on `initialize()` so constructing the engine
 * (or `BergamotTranslator`) has zero upfront cost. All CPU-intensive WASM
 * initialization, model loading, and translation execute off the main thread.
 */
export class WorkerBergamotEngine implements IBergamotEngine {
	private readonly createWorker: () => Worker;
	private readonly transferBuffers: boolean;

	private worker: Worker | null = null;
	private remoteEngine: Comlink.Remote<IBergamotEngine> | null = null;

	constructor(options: WorkerBergamotEngineOptions) {
		this.createWorker = options.createWorker;
		this.transferBuffers = options.transferBuffers ?? false;
	}

	public async initialize(options?: BergamotEngineOptions): Promise<void> {
		if (!this.worker || !this.remoteEngine) {
			const worker = this.createWorker();
			this.worker = worker;
			this.remoteEngine = Comlink.wrap<IBergamotEngine>(worker);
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
		const remote = this.getRemoteEngine();
		if (this.transferBuffers) {
			return remote.loadTranslationModel(
				direction,
				Comlink.transfer(buffers, collectTransferables(buffers)),
			);
		}
		return remote.loadTranslationModel(direction, buffers);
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
			} finally {
				remote[Comlink.releaseProxy]();
			}
		}

		if (worker) {
			worker.terminate();
		}
	}

	private getRemoteEngine(): Comlink.Remote<IBergamotEngine> {
		if (!this.remoteEngine) {
			throw new Error(
				'WorkerBergamotEngine is not initialized. Call initialize() first.',
			);
		}
		return this.remoteEngine;
	}
}
