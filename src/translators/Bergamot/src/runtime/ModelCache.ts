/** Cache for downloaded translation-model files. Keys include the URL and checksum. */
export interface ModelCache {
	get(key: string): Promise<ArrayBuffer | undefined>;
	set(key: string, value: ArrayBuffer): Promise<void>;
	delete(key: string): Promise<void>;
	getOrLoad(key: string, load: () => Promise<ArrayBuffer>): Promise<ArrayBuffer>;
}

/** In-memory cache shared by browser and Node implementations. */
export class MemoryModelCache implements ModelCache {
	private readonly values = new Map<string, ArrayBuffer>();
	private readonly pending = new Map<string, Promise<ArrayBuffer>>();

	public async get(key: string) {
		return this.values.get(key)?.slice(0);
	}

	public async set(key: string, value: ArrayBuffer) {
		this.values.set(key, value.slice(0));
	}

	public async delete(key: string) {
		this.values.delete(key);
		this.pending.delete(key);
	}

	public async getOrLoad(key: string, load: () => Promise<ArrayBuffer>) {
		const cached = this.values.get(key);
		if (cached) return cached.slice(0);

		let promise = this.pending.get(key);
		if (!promise) {
			promise = load()
				.then((value) => {
					const copy = value.slice(0);
					this.values.set(key, copy);
					return copy.slice(0);
				})
				.finally(() => this.pending.delete(key));
			this.pending.set(key, promise);
		}
		return (await promise).slice(0);
	}

	public get size() {
		return this.values.size;
	}
}

/** Runtime-specific cache types leave room for persistent implementations. */
export class NodeModelCache extends MemoryModelCache {}
export class BrowserModelCache extends MemoryModelCache {}