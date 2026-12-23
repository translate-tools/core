import { existsSync } from 'node:fs';
import path from 'node:path';

import { BergamotFileSystemModelStorage } from '../model/storage/BergamotFileSystemModelStorage';
import {
	BergamotCachedModelProvider,
	BergamotMozillaRegistryProvider,
	BergamotRegistryModelProvider,
	TranslationDirection,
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

export const downloadModelsInCache = async (
	languages: TranslationDirection[],
	cacheDir: string = findBergamotTestCacheDir(),
) => {
	const storage = new BergamotFileSystemModelStorage(cacheDir);

	const modelProvider = new BergamotCachedModelProvider(
		new BergamotRegistryModelProvider({
			registryProvider: new BergamotMozillaRegistryProvider(),
		}),
		storage,
	);

	await Promise.all(languages.map((direction) => modelProvider.getModel(direction)));
};
