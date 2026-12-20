import { LanguagesDirection, ModelBuffers } from '../../types';

import { IBergamotModelStorage } from '../types';

const toKey = ({ from, to }: LanguagesDirection): string => JSON.stringify({ from, to });

/**
 * Isomorphic in-memory implementation of `IBergamotModelStorage`.
 * Works identically in browsers, Web Workers, and Node.js.
 */
export class MemoryModelStorage implements IBergamotModelStorage {
	private readonly store = new Map<string, ModelBuffers>();

	public list(): Promise<LanguagesDirection[]> {
		return Promise.resolve(
			Array.from(this.store.keys()).map(
				(key) => JSON.parse(key) as LanguagesDirection,
			),
		);
	}

	public has(direction: LanguagesDirection): Promise<boolean> {
		return Promise.resolve(this.store.has(toKey(direction)));
	}

	public get(direction: LanguagesDirection): Promise<ModelBuffers | null> {
		return Promise.resolve(this.store.get(toKey(direction)) ?? null);
	}

	public set(direction: LanguagesDirection, buffers: ModelBuffers): Promise<void> {
		this.store.set(toKey(direction), buffers);
		return Promise.resolve();
	}

	public delete(direction: LanguagesDirection): Promise<void> {
		this.store.delete(toKey(direction));
		return Promise.resolve();
	}
}
