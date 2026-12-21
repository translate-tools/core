import { existsSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { basicFetcher } from '../../../utils/fetcher/basicFetcher';

import {
	DEFAULT_MOZILLA_REGISTRY_URL,
	MozillaBergamotRegistryProvider,
} from '../model/registry/MozillaBergamotRegistryProvider';
import {
	BergamotEngine,
	BergamotModelRouter,
	BergamotTranslator,
	CachedBergamotModelProvider,
	FileSystemModelStorage,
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

/**
 * Creates a `BergamotTranslator` backed by `FileSystemModelStorage` inside
 * the nearest `node_modules/.cache/bergamot` directory so models are downloaded
 * once and reused from disk across test runs.
 */
export const createCachedTestBergamotTranslator = (
	cacheDir: string = findBergamotTestCacheDir(),
) => {
	const storage = new FileSystemModelStorage(cacheDir);

	const registryProvider = new MozillaBergamotRegistryProvider(basicFetcher, {
		registryUrl: DEFAULT_MOZILLA_REGISTRY_URL,
	});

	const modelProvider0 = new RegistryBergamotModelProvider({
		registryProvider,
		fetcher: basicFetcher,
	});
	const modelProvider = new CachedBergamotModelProvider(modelProvider0, storage);
	const router = new BergamotModelRouter({ pivotLanguage: 'en' });
	const engine = new BergamotEngine();

	return {
		translator: new BergamotTranslator({ engine, modelProvider, router }),
		storage,
		modelProvider,
		router,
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
	const router = new BergamotModelRouter({ pivotLanguage: 'en' });
	const engine = new BergamotEngine();

	return {
		translator: new BergamotTranslator({ engine, modelProvider, router }),
		storage,
		modelProvider,
		router,
		engine,
	};
};

/**
 * Spawns a Node worker thread running the real TypeScript worker source
 * (`bergamot.node-worker.ts`), compiled on the fly inside the thread by tsx's
 * CommonJS require hook — registered via the worker's `execArgv`
 * (`--require tsx/cjs`).
 *
 * Composable by design: pass it as `createWorker` to
 * `NodeWorkerBergamotEngine`. Tests execute the real sources with zero build
 * step and never touch `dist/`.
 */
export const createTestNodeWorker = (): Worker =>
	new Worker(path.join(__dirname, '../engine/worker/bergamot.node-worker.ts'), {
		execArgv: ['--require', 'tsx/cjs'],
	});
