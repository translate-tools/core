import { homedir } from 'node:os';
import path from 'node:path';

import { BergamotTranslator, BergamotTranslatorOptions } from './BergamotTranslator';
import { IBergamotEngine } from './engine/types';
import { BergamotNodeWorkerEngine } from './engine/worker/BergamotNodeWorkerEngine';
import { BergamotFileSystemModelStorage } from './model/storage/BergamotFileSystemModelStorage';

export type BergamotNodeTranslatorOptions = BergamotTranslatorOptions & {
	/**
	 * Directory for persistent model cache. Defaults to
	 * `XDG_CACHE_HOME/anylang/bergamot` or `~/.cache/anylang/bergamot`.
	 */
	cacheDir?: string;

	/** Engine override; defaults to a Node worker engine. */
	engine?: IBergamotEngine;
};

/**
 * Ready-to-use Node translator: worker engine, persistent disk model cache and
 * registry fallback. Cached models work offline.
 */
export class BergamotNodeTranslator extends BergamotTranslator {
	constructor(options: BergamotNodeTranslatorOptions = {}) {
		const { cacheDir, engine, modelStorage, ...translatorOptions } = options;
		const cacheRoot = process.env.XDG_CACHE_HOME ?? path.join(homedir(), '.cache');

		super(engine ?? new BergamotNodeWorkerEngine(), {
			...translatorOptions,
			modelStorage:
				modelStorage ??
				new BergamotFileSystemModelStorage(
					cacheDir ?? path.join(cacheRoot, 'anylang', 'bergamot'),
				),
		});
	}
}
