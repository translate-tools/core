import { BergamotFileSystemModelStorage } from '../model/storage/BergamotFileSystemModelStorage';
import { findBergamotTestCacheDir } from './cache';
import {
	BergamotCachedModelProvider,
	BergamotEngine,
	BergamotMozillaRegistryProvider,
	BergamotRegistryModelProvider,
	BergamotStorageModelProvider,
	BergamotTranslator,
} from '..';

type CachedTestModelSourceOptions = {
	cacheDir?: string;
};

type CachedTestTranslatorOptions = CachedTestModelSourceOptions & {
	engine?: BergamotEngine;
};

/**
 * Creates a disk-cached model provider backed by the nearest
 * `node_modules/.cache/bergamot` directory.
 */
export const createCachedTestModelProvider = ({
	cacheDir = findBergamotTestCacheDir(),
}: CachedTestModelSourceOptions = {}) => {
	const storage = new BergamotFileSystemModelStorage(cacheDir);

	const modelProvider = new BergamotCachedModelProvider(
		new BergamotRegistryModelProvider({
			registryProvider: new BergamotMozillaRegistryProvider(),
		}),
		storage,
	);

	return { storage, modelProvider };
};

/**
 * Creates a `BergamotTranslator` backed by `BergamotFileSystemModelStorage` inside
 * the nearest `node_modules/.cache/bergamot` directory so models are downloaded
 * once and reused from disk across test runs.
 */
export const createCachedTestBergamotTranslator = ({
	cacheDir = findBergamotTestCacheDir(),
	engine = new BergamotEngine(),
}: CachedTestTranslatorOptions = {}) => {
	const { storage, modelProvider } = createCachedTestModelProvider({ cacheDir });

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
	const storage = new BergamotFileSystemModelStorage(cacheDir);
	const modelProvider = new BergamotStorageModelProvider(storage);
	const engine = new BergamotEngine();

	return {
		translator: new BergamotTranslator(engine, { modelProvider }),
		storage,
		modelProvider,
		engine,
	};
};
