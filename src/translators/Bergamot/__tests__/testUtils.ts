import { existsSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { loadBergamotWasmModule } from '../engine/wasmLoader';
import {
	BergamotEngine,
	BergamotEngineOptions,
	BergamotTranslator,
	CachedBergamotModelProvider,
	FileSystemModelStorage,
	LanguagesDirection,
	ModelBuffers,
	MozillaBergamotRegistryProvider,
	RegistryBergamotModelProvider,
	StorageBergamotModelProvider,
} from '..';

type WasmModule = Awaited<ReturnType<typeof loadBergamotWasmModule>>;

export type TrackedDeleteHandle = {
	deleteCalls: number;
};

export type TrackedWasmGeneration = {
	allocatedBytes: number;
	models: TrackedDeleteHandle[];
	services: TrackedDeleteHandle[];
	vectors: TrackedDeleteHandle[];
};

export type TrackedWasmModuleLoader = {
	generations: TrackedWasmGeneration[];
	wasmModuleLoader: (options: BergamotEngineOptions) => Promise<WasmModule>;
};

const trackDeletes = <T extends { delete(): void }>(
	instance: T,
	record: TrackedDeleteHandle,
): T => {
	const originalDelete = instance.delete.bind(instance);

	Object.defineProperty(instance, 'delete', {
		configurable: true,
		value: () => {
			record.deleteCalls += 1;
			originalDelete();
		},
		writable: true,
	});

	return instance;
};

/**
 * Wraps the real WASM module loader with spies that record created handles,
 * their delete calls, and bytes copied into aligned WASM memory. The underlying
 * module is always the real Emscripten build.
 */
export const createTrackedWasmModuleLoader = (): TrackedWasmModuleLoader => {
	const generations: TrackedWasmGeneration[] = [];

	const wasmModuleLoader = async (options: BergamotEngineOptions) => {
		const module = await loadBergamotWasmModule(options);
		const generation: TrackedWasmGeneration = {
			allocatedBytes: 0,
			models: [],
			services: [],
			vectors: [],
		};

		generations.push(generation);

		const OriginalAlignedMemory = module.AlignedMemory;

		module.AlignedMemory = new Proxy(OriginalAlignedMemory, {
			construct(target, args: unknown[], newTarget) {
				generation.allocatedBytes += Number(args[0]);
				return Reflect.construct(target, args, newTarget) as object;
			},
		});

		const OriginalBlockingService = module.BlockingService;

		module.BlockingService = new Proxy(OriginalBlockingService, {
			construct(target, args: unknown[], newTarget) {
				const instance = Reflect.construct(
					target,
					args,
					newTarget,
				) as InstanceType<typeof OriginalBlockingService>;
				const record: TrackedDeleteHandle = { deleteCalls: 0 };

				generation.services.push(record);

				return trackDeletes(instance, record);
			},
		});

		const OriginalTranslationModel = module.TranslationModel;

		module.TranslationModel = new Proxy(OriginalTranslationModel, {
			construct(target, args: unknown[], newTarget) {
				const instance = Reflect.construct(
					target,
					args,
					newTarget,
				) as InstanceType<typeof OriginalTranslationModel>;
				const record: TrackedDeleteHandle = { deleteCalls: 0 };

				generation.models.push(record);

				return trackDeletes(instance, record);
			},
		});

		const wrapVector = <T extends { delete(): void }>(
			ctor: new () => T,
		): new () => T =>
			new Proxy(ctor, {
				construct(target, args: unknown[], newTarget) {
					const instance = Reflect.construct(target, args, newTarget) as T;
					const record: TrackedDeleteHandle = { deleteCalls: 0 };

					generation.vectors.push(record);

					return trackDeletes(instance, record);
				},
			});

		module.VectorString = wrapVector(module.VectorString);
		module.VectorResponseOptions = wrapVector(module.VectorResponseOptions);

		return module;
	};

	return { generations, wasmModuleLoader };
};

export const getModelBuffersByteLength = (buffers: ModelBuffers): number =>
	buffers.model.byteLength +
	buffers.shortlist.byteLength +
	buffers.vocabs.reduce((total, vocab) => total + vocab.byteLength, 0) +
	(buffers.qualityModel?.byteLength ?? 0);

/**
 * Walks up the directory tree from `startDir` to locate the nearest
 * `node_modules` directory and returns `<nearest>/node_modules/.cache/bergamot`.
 */
const findBergamotTestCacheDir = (startDir: string = __dirname): string => {
	let currentDir = path.resolve(startDir);

	// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
	while (true) {
		const candidate = path.join(currentDir, 'node_modules');
		if (existsSync(candidate)) {
			return path.join(candidate, '.cache', 'bergamot');
		}

		const parentDir = path.dirname(currentDir);
		if (parentDir === currentDir) {
			throw new Error(
				`Could not locate nearest "node_modules" directory starting from "${startDir}"`,
			);
		}
		currentDir = parentDir;
	}
};

export const downloadModelsInCache = async (
	languages: LanguagesDirection[],
	cacheDir: string = findBergamotTestCacheDir(),
) => {
	const storage = new FileSystemModelStorage(cacheDir);

	const modelProvider = new CachedBergamotModelProvider(
		new RegistryBergamotModelProvider({
			registryProvider: new MozillaBergamotRegistryProvider(),
		}),
		storage,
	);

	await Promise.all(languages.map((direction) => modelProvider.getModel(direction)));
};

/**
 * Creates a `BergamotTranslator` backed by `FileSystemModelStorage` inside
 * the nearest `node_modules/.cache/bergamot` directory so models are downloaded
 * once and reused from disk across test runs.
 */
export const createCachedTestBergamotTranslator = ({
	cacheDir = findBergamotTestCacheDir(),
	engine = new BergamotEngine(),
}: {
	cacheDir?: string;
	engine?: BergamotEngine;
} = {}) => {
	const storage = new FileSystemModelStorage(cacheDir);

	const modelProvider = new CachedBergamotModelProvider(
		new RegistryBergamotModelProvider({
			registryProvider: new MozillaBergamotRegistryProvider(),
		}),
		storage,
	);

	return {
		translator: new BergamotTranslator(engine, { modelProvider }),
		storage,
		modelProvider,
		engine,
	};
};

/**
 * Creates a pure offline `BergamotTranslator` that reads only from local disk cache
 * and never touches the network.
 */
export const createOfflineTestBergamotTranslator = (
	cacheDir: string = findBergamotTestCacheDir(),
) => {
	const storage = new FileSystemModelStorage(cacheDir);
	const modelProvider = new StorageBergamotModelProvider(storage);
	const engine = new BergamotEngine();

	return {
		translator: new BergamotTranslator(engine, { modelProvider }),
		storage,
		modelProvider,
		engine,
	};
};

/**
 * Spawns a Node worker thread running the real TypeScript worker source
 * (`bergamot.node-worker.ts`), compiled on the fly inside the thread by tsx's
 * CommonJS require hook — registered via the worker's `execArgv`
 * (`--require tsx/cjs`). Node ignores `--import`/loader ESM flags for a
 * CJS-format worker entry, so `--require` is the only mechanism that works.
 *
 * Composable by design: pass it as `createWorker` to
 * `NodeWorkerBergamotEngine`. Tests execute the real sources with zero build
 * step and never touch `dist/`.
 */
export const createTestNodeWorker = (): Worker =>
	new Worker(path.join(__dirname, '../engine/worker/bergamot.node-worker.ts'), {
		execArgv: ['--require', 'tsx/cjs'],
	});
