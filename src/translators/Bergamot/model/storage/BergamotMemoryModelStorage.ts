import { ModelBuffers, TranslationDirection } from '../../types';

import { IBergamotModelStorage } from '../types';

const toKey = ({ from, to }: TranslationDirection): string =>
	JSON.stringify({ from, to });

/**
 * Isomorphic in-memory implementation of `IBergamotModelStorage`.
 * Works identically in browsers, Web Workers, and Node.js.
 */
export class BergamotMemoryModelStorage implements IBergamotModelStorage {
	private readonly store = new Map<string, ModelBuffers>();

	public list(): Promise<TranslationDirection[]> {
		return Promise.resolve(
			Array.from(this.store.keys()).map(
				(key) => JSON.parse(key) as TranslationDirection,
			),
		);
	}

	public has(direction: TranslationDirection): Promise<boolean> {
		return Promise.resolve(this.store.has(toKey(direction)));
	}

	public get(direction: TranslationDirection): Promise<ModelBuffers | null> {
		return Promise.resolve(this.store.get(toKey(direction)) ?? null);
	}

	public set(direction: TranslationDirection, buffers: ModelBuffers): Promise<void> {
		this.store.set(toKey(direction), buffers);
		return Promise.resolve();
	}

	public delete(direction: TranslationDirection): Promise<void> {
		this.store.delete(toKey(direction));
		return Promise.resolve();
	}
}
