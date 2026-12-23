import * as Comlink from 'comlink';

import { ModelBuffers, TranslationDirection } from '../../types';

import {
	BergamotEngineOptions,
	BergamotLoadTranslationModelsOptions,
	BergamotModelLoadRequest,
	BergamotTranslateRequest,
	IBergamotEngine,
} from '../types';

export const DEFAULT_WORKER_TIMEOUT_MS = 120_000;

export const getErrorMessage = (error: unknown): string => {
	if (error instanceof Error) {
		return error.message;
	}
	if (typeof error === 'string') {
		return error;
	}
	return 'Unknown error';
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

const collectRequestTransferables = (
	requests: readonly BergamotModelLoadRequest[],
): Transferable[] => requests.flatMap(({ buffers }) => collectTransferables(buffers));

export type BergamotWorkerEngineOptions<TWorker> = {
	engineName: string;
	timeoutMs?: number;
	transferBuffers?: boolean;
	spawnWorker: () => TWorker;
	endpoint?: (worker: TWorker) => Comlink.Endpoint;
	watchFailures: (worker: TWorker, fail: (error: Error) => void) => () => void;
	terminateWorker: (worker: TWorker) => Promise<void>;
};

type WorkerConnection<TWorker> = {
	worker: TWorker;
	remoteEngine: Comlink.Remote<IBergamotEngine>;
	failure: Promise<never>;
	rejectFailure: (error: Error) => void;
	detachFailureListeners: () => void;
};

export const createBergamotWorkerEngine = <TWorker>({
	engineName,
	timeoutMs = DEFAULT_WORKER_TIMEOUT_MS,
	transferBuffers = false,
	spawnWorker,
	endpoint,
	watchFailures,
	terminateWorker,
}: BergamotWorkerEngineOptions<TWorker>): IBergamotEngine => {
	let connection: WorkerConnection<TWorker> | null = null;

	const resolveEndpoint = (worker: TWorker): Comlink.Endpoint => {
		if (endpoint) {
			return endpoint(worker);
		}
		return worker as unknown as Comlink.Endpoint;
	};

	const terminate = (worker: TWorker): Promise<void> =>
		Promise.resolve()
			.then(() => terminateWorker(worker))
			.catch(() => undefined);

	const failConnection = (failed: WorkerConnection<TWorker>, error: Error): void => {
		if (connection !== failed) {
			return;
		}

		connection = null;
		failed.detachFailureListeners();
		failed.rejectFailure(error);
		void terminate(failed.worker);
	};

	const createConnection = (): WorkerConnection<TWorker> => {
		const setupFailed = (cause: unknown): Error =>
			new Error(`${engineName} worker setup failed: ${getErrorMessage(cause)}`);

		let worker: TWorker | null = null;

		try {
			const spawned = spawnWorker();
			worker = spawned;

			const remoteEngine = Comlink.wrap<IBergamotEngine>(resolveEndpoint(spawned));

			let rejectFailure: ((error: Error) => void) | null = null;
			const failure = new Promise<never>((_, reject) => {
				rejectFailure = reject;
			});
			void failure.catch(() => undefined);

			const created: WorkerConnection<TWorker> = {
				worker: spawned,
				remoteEngine,
				failure,
				rejectFailure: (error) => rejectFailure?.(error),
				detachFailureListeners: () => undefined,
			};

			created.detachFailureListeners = watchFailures(spawned, (error) => {
				failConnection(created, error);
			});

			return created;
		} catch (cause) {
			if (worker !== null) {
				void terminate(worker);
			}
			throw setupFailed(cause);
		}
	};

	const getConnection = (): WorkerConnection<TWorker> => {
		if (!connection) {
			connection = createConnection();
		}

		return connection;
	};

	const runOperation = <T>(
		active: WorkerConnection<TWorker>,
		operation: (remote: Comlink.Remote<IBergamotEngine>) => Promise<T>,
	): Promise<T> => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let timeout: Promise<never> | null = null;

		if (timeoutMs > 0) {
			timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					const error = new Error(
						`${engineName}: worker request timed out after ${timeoutMs}ms`,
					);
					failConnection(active, error);
					reject(error);
				}, timeoutMs);
			});
		}

		let operationPromise: Promise<T>;

		try {
			operationPromise = operation(active.remoteEngine);
		} catch (cause) {
			const error =
				cause instanceof Error ? cause : new Error(getErrorMessage(cause));
			failConnection(active, error);
			return Promise.reject(error);
		}

		return Promise.race([
			operationPromise,
			active.failure,
			...(timeout === null ? [] : [timeout]),
		]).finally(() => {
			if (timer !== undefined) {
				clearTimeout(timer);
			}
		});
	};

	const dispose = (): Promise<void> => {
		const active = connection;

		if (!active) {
			return Promise.resolve();
		}

		connection = null;
		active.detachFailureListeners();
		active.rejectFailure(
			new Error(`${engineName} was disposed before the worker request completed.`),
		);

		try {
			active.remoteEngine[Comlink.releaseProxy]();
		} catch (cause) {
			void cause;
		}

		return terminate(active.worker);
	};

	const initialize = async (options?: BergamotEngineOptions): Promise<void> => {
		try {
			await runOperation(getConnection(), (remote) => remote.initialize(options));
		} catch (error) {
			await dispose();
			throw error;
		}
	};

	const runRpc = <T>(
		operation: (remote: Comlink.Remote<IBergamotEngine>) => Promise<T>,
	): Promise<T> => {
		if (!connection) {
			throw new Error(`${engineName} is not initialized. Call initialize() first.`);
		}

		return runOperation(connection, operation);
	};

	return {
		initialize,
		hasTranslationModel: (direction: TranslationDirection) =>
			runRpc((remote) => remote.hasTranslationModel(direction)),
		loadTranslationModels: (
			requests: readonly BergamotModelLoadRequest[],
			options?: BergamotLoadTranslationModelsOptions,
		) =>
			runRpc((remote) => {
				if (transferBuffers) {
					return remote.loadTranslationModels(
						Comlink.transfer(requests, collectRequestTransferables(requests)),
						options,
					);
				}

				return remote.loadTranslationModels(requests, options);
			}),
		freeTranslationModels: (directions: readonly TranslationDirection[]) =>
			runRpc((remote) => remote.freeTranslationModels(directions)),
		translate: (request: BergamotTranslateRequest) =>
			runRpc((remote) => remote.translate(request)),
		dispose,
	};
};
