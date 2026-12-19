import { existsSync } from 'node:fs';
import path from 'node:path';

import { basicFetcher } from '../../../utils/fetcher/basicFetcher';

import {
	BergamotEngine,
	BergamotModelRouter,
	BergamotTranslator,
	CachedBergamotModelProvider,
	DEFAULT_BERGAMOT_REGISTRY_URL,
	FileSystemModelStorage,
	RegistryBergamotModelProvider,
	StorageBergamotModelProvider,
} from '..';

/**
 * Walks up the directory tree from `startDir` to locate the nearest
 * `node_modules` directory and returns `<nearest>/node_modules/.cache/bergamot`.
 */
export const findBergamotTestCacheDir = (startDir: string = __dirname): string => {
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
	const registryProvider = new RegistryBergamotModelProvider({
		registryUrl: DEFAULT_BERGAMOT_REGISTRY_URL,
		fetcher: basicFetcher,
	});
	const modelProvider = new CachedBergamotModelProvider(registryProvider, storage);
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
