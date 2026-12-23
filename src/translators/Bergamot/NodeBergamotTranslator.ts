import { homedir } from 'node:os';
import path from 'node:path';

import { BergamotTranslator, BergamotTranslatorOptions } from './BergamotTranslator';
import { IBergamotEngine } from './engine/types';
import { NodeWorkerBergamotEngine } from './engine/worker/NodeWorkerBergamotEngine';
import { CachedBergamotModelProvider } from './model/CachedBergamotModelProvider';
import { RegistryBergamotModelProvider } from './model/registry/RegistryBergamotModelProvider';
import { FileSystemModelStorage } from './model/storage/FileSystemModelStorage';

export type NodeBergamotTranslatorOptions = BergamotTranslatorOptions & {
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
export class NodeBergamotTranslator extends BergamotTranslator {
	constructor(options: NodeBergamotTranslatorOptions = {}) {
		const { cacheDir, engine, ...translatorOptions } = options;
		const cacheRoot = process.env.XDG_CACHE_HOME ?? path.join(homedir(), '.cache');
		const modelProvider =
			translatorOptions.modelProvider ??
			new CachedBergamotModelProvider(
				new RegistryBergamotModelProvider(),
				new FileSystemModelStorage(
					cacheDir ?? path.join(cacheRoot, 'anylang', 'bergamot'),
				),
			);

		super(engine ?? new NodeWorkerBergamotEngine(), {
			...translatorOptions,
			modelProvider,
		});
	}
}
