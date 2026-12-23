import { existsSync } from 'node:fs';
import path from 'node:path';

import { FileSystemModelStorage } from '../model/storage/FileSystemModelStorage';
import {
	CachedBergamotModelProvider,
	LanguagesDirection,
	MozillaBergamotRegistryProvider,
	RegistryBergamotModelProvider,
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
