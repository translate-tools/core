import { existsSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import {
	BergamotEngine,
	BergamotTranslator,
	CachedBergamotModelProvider,
	FileSystemModelStorage,
	LanguagesDirection,
	MozillaBergamotRegistryProvider,
	RegistryBergamotModelProvider,
	StorageBergamotModelProvider,
} from '..';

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
export const createCachedTestBergamotTranslator = (
	cacheDir: string = findBergamotTestCacheDir(),
) => {
	const storage = new FileSystemModelStorage(cacheDir);

	const modelProvider = new CachedBergamotModelProvider(
		new RegistryBergamotModelProvider({
			registryProvider: new MozillaBergamotRegistryProvider(),
		}),
		storage,
	);
	const engine = new BergamotEngine();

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
