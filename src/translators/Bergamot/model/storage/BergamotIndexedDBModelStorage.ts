/* eslint-disable @typescript-eslint/prefer-promise-reject-errors */
import { z } from 'zod';

import { ModelBuffers, TranslationDirection } from '../../types';

import { IBergamotModelStorage } from '../types';

const DATABASE_VERSION = 1;
const STORE_NAME = 'models';

const modelRecordSchema = z.object({
	from: z.string(),
	to: z.string(),
	model: z.instanceof(ArrayBuffer),
	shortlist: z.instanceof(ArrayBuffer),
	vocabs: z.array(z.instanceof(ArrayBuffer)),
	qualityModel: z.instanceof(ArrayBuffer).nullable(),
	config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
});

type ModelRecord = z.infer<typeof modelRecordSchema>;

export type BergamotIndexedDBModelStorageOptions = {
	/**
	 * IndexedDB factory override; defaults to `globalThis.indexedDB`.
	 */
	indexedDB?: IDBFactory;
};

const getErrorMessage = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

const toKey = ({ from, to }: TranslationDirection): [string, string] => [from, to];

const toRecord = (
	{ from, to }: TranslationDirection,
	buffers: ModelBuffers,
): ModelRecord => ({
	from,
	to,
	model: buffers.model,
	shortlist: buffers.shortlist,
	vocabs: buffers.vocabs,
	qualityModel: buffers.qualityModel,
	...(buffers.config === undefined ? {} : { config: buffers.config }),
});

const toBuffers = (record: unknown): ModelBuffers | null => {
	const parsed = modelRecordSchema.safeParse(record);

	if (!parsed.success) {
		return null;
	}

	const { model, shortlist, vocabs, qualityModel, config } = parsed.data;

	return {
		model,
		shortlist,
		vocabs,
		qualityModel,
		...(config === undefined ? {} : { config }),
	};
};

const toDirectionFromKey = (key: IDBValidKey): TranslationDirection | null => {
	if (!Array.isArray(key) || key.length !== 2) {
		return null;
	}

	const [from, to] = key;

	if (typeof from !== 'string' || typeof to !== 'string') {
		return null;
	}

	return { from, to };
};

/**
 * Browser IndexedDB implementation of `IBergamotModelStorage`.
 *
 * Stores one complete record per direct model keyed by `[from, to]`.
 * Each `set` is one atomic read/write transaction, so readers observe either
 * the previous or the new complete model, never a mix of buffers. Connections
 * are opened lazily per operation and closed afterwards.
 */
export class BergamotIndexedDBModelStorage implements IBergamotModelStorage {
	private readonly databaseName: string;
	private readonly factory: IDBFactory | undefined;

	constructor(
		databaseName: string,
		options: BergamotIndexedDBModelStorageOptions = {},
	) {
		this.databaseName = databaseName;
		this.factory =
			options.indexedDB ??
			(typeof indexedDB === 'undefined' ? undefined : indexedDB);
	}

	public async list(): Promise<TranslationDirection[]> {
		const keys = await this.runRequest<IDBValidKey[]>('readonly', (store) =>
			store.getAllKeys(),
		);

		return keys
			.map(toDirectionFromKey)
			.filter((direction): direction is TranslationDirection => direction !== null);
	}

	public async has(direction: TranslationDirection): Promise<boolean> {
		return (await this.get(direction)) !== null;
	}

	public async get(direction: TranslationDirection): Promise<ModelBuffers | null> {
		const record = await this.runRequest<unknown>(
			'readonly',
			(store) => store.get(toKey(direction)) as IDBRequest<unknown>,
		);

		return toBuffers(record);
	}

	public async set(
		direction: TranslationDirection,
		buffers: ModelBuffers,
	): Promise<void> {
		await this.runRequest<IDBValidKey>('readwrite', (store) =>
			store.put(toRecord(direction, buffers)),
		);
	}

	public async delete(direction: TranslationDirection): Promise<void> {
		await this.runRequest<undefined>('readwrite', (store) =>
			store.delete(toKey(direction)),
		);
	}

	private openDatabase(): Promise<IDBDatabase> {
		const factory = this.factory;

		if (!factory) {
			return Promise.reject(
				new Error(
					`IndexedDB is not available in this environment (database "${this.databaseName}")`,
				),
			);
		}

		return new Promise<IDBDatabase>((resolve, reject) => {
			const request = factory.open(this.databaseName, DATABASE_VERSION);

			request.onupgradeneeded = () => {
				const db = request.result;

				if (!db.objectStoreNames.contains(STORE_NAME)) {
					db.createObjectStore(STORE_NAME, { keyPath: ['from', 'to'] });
				}
			};
			request.onsuccess = () => {
				const db = request.result;

				db.onversionchange = () => {
					db.close();
				};
				resolve(db);
			};
			request.onerror = () => {
				reject(
					new Error(
						`Could not open IndexedDB database "${this.databaseName}": ${getErrorMessage(request.error)}`,
					),
				);
			};
			request.onblocked = () => {
				reject(
					new Error(
						`Opening IndexedDB database "${this.databaseName}" was blocked`,
					),
				);
			};
		});
	}

	private async runRequest<T>(
		mode: IDBTransactionMode,
		createRequest: (store: IDBObjectStore) => IDBRequest<T>,
	): Promise<T> {
		const db = await this.openDatabase();

		try {
			return await new Promise<T>((resolve, reject) => {
				const transaction = db.transaction(STORE_NAME, mode);
				let result: T | undefined;
				let failure: unknown;

				transaction.oncomplete = () => {
					resolve(result as T);
				};
				transaction.onabort = () => {
					reject(
						failure ??
							transaction.error ??
							new Error(
								`IndexedDB transaction for database "${this.databaseName}" was aborted`,
							),
					);
				};

				try {
					const request = createRequest(transaction.objectStore(STORE_NAME));

					request.onsuccess = () => {
						result = request.result;
					};
					request.onerror = () => {
						failure = request.error;
					};
				} catch (error) {
					failure = error;

					try {
						transaction.abort();
					} catch {
						reject(error);
					}
				}
			});
		} finally {
			db.close();
		}
	}
}
