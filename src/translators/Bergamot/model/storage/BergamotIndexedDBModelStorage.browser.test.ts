import { ModelBuffers, TranslationDirection } from '../../types';

import { BergamotIndexedDBModelStorage } from './BergamotIndexedDBModelStorage';

const DATABASE_NAME = 'anylang-indexeddb-test';
const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const TR_EN: TranslationDirection = { from: 'tr', to: 'en' };

const buffer = (text: string): ArrayBuffer => {
	const bytes = new TextEncoder().encode(text);
	const result = new ArrayBuffer(bytes.byteLength);
	new Uint8Array(result).set(bytes);
	return result;
};

const decode = (buffer: ArrayBuffer | null): string | null =>
	buffer === null ? null : new TextDecoder().decode(buffer);

const model = (tag: string): ModelBuffers => ({
	model: buffer(`${tag}:model`),
	shortlist: buffer(`${tag}:shortlist`),
	vocabs: [buffer(`${tag}:vocab`)],
	qualityModel: null,
	config: { tag },
});

const deleteDatabase = (databaseName: string): Promise<void> =>
	new Promise((resolve, reject) => {
		const request = indexedDB.deleteDatabase(databaseName);

		request.onsuccess = () => resolve();
		request.onerror = () => reject(request.error);
	});

beforeEach(() => deleteDatabase(DATABASE_NAME));
afterAll(() => deleteDatabase(DATABASE_NAME));

describe('BergamotIndexedDBModelStorage', () => {
	test('persists buffers and reads them back from another instance', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		await storage.set(EN_RU, model('v1'));

		const reopened = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		const stored = await reopened.get(EN_RU);

		expect(await reopened.has(EN_RU)).toBe(true);
		expect(await reopened.list()).toEqual([EN_RU]);
		expect(stored).not.toBeNull();
		expect(decode(stored!.model)).toBe('v1:model');
		expect(decode(stored!.shortlist)).toBe('v1:shortlist');
		expect(stored!.vocabs.map(decode)).toEqual(['v1:vocab']);
		expect(decode(stored!.qualityModel)).toBeNull();
		expect(stored!.config).toEqual({ tag: 'v1' });
	});

	test('reports missing models and ignores deleting them', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);

		expect(await storage.list()).toEqual([]);
		expect(await storage.has(EN_RU)).toBe(false);
		expect(await storage.get(EN_RU)).toBeNull();
		await storage.delete(EN_RU);
		expect(await storage.list()).toEqual([]);
	});

	test('overwriting replaces the complete model without stale buffers', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		await storage.set(EN_RU, {
			...model('v1'),
			vocabs: [buffer('v1:vocab:0'), buffer('v1:vocab:1')],
			qualityModel: buffer('v1:quality'),
		});

		await storage.set(EN_RU, model('v2'));

		const stored = await storage.get(EN_RU);

		expect(decode(stored!.model)).toBe('v2:model');
		expect(stored!.vocabs.map(decode)).toEqual(['v2:vocab']);
		expect(stored!.qualityModel).toBeNull();
		expect(stored!.config).toEqual({ tag: 'v2' });
		expect(await storage.list()).toEqual([EN_RU]);
	});

	test('a failed write preserves the previously stored model', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		await storage.set(EN_RU, model('v1'));

		const broken: ModelBuffers = {
			...model('v2'),
			config: { broken: (() => undefined) as unknown as string },
		};

		await expect(storage.set(EN_RU, broken)).rejects.toThrow();

		expect(await storage.has(EN_RU)).toBe(true);
		expect(decode((await storage.get(EN_RU))!.model)).toBe('v1:model');
	});

	test('concurrent writes leave one complete version', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		await storage.set(EN_RU, model('v0'));

		await Promise.all(
			['v1', 'v2', 'v3', 'v4'].map((tag) => storage.set(EN_RU, model(tag))),
		);

		const stored = await storage.get(EN_RU);
		const tag = decode(stored!.model)?.replace(':model', '');

		expect(['v1', 'v2', 'v3', 'v4']).toContain(tag);
		expect(decode(stored!.shortlist)).toBe(`${tag}:shortlist`);
		expect(stored!.vocabs.map(decode)).toEqual([`${tag}:vocab`]);
		expect(stored!.config).toEqual({ tag });
	});

	test('keeps directions isolated and deletes only the requested one', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		await storage.set(EN_RU, model('en-ru'));
		await storage.set(TR_EN, model('tr-en'));

		expect(await storage.list()).toEqual(expect.arrayContaining([EN_RU, TR_EN]));

		await storage.delete(EN_RU);

		expect(await storage.list()).toEqual([TR_EN]);
		expect(await storage.has(EN_RU)).toBe(false);
		expect(decode((await storage.get(TR_EN))!.model)).toBe('tr-en:model');
	});

	test('isolates models stored in different databases', async () => {
		const firstDb = `${DATABASE_NAME}-a`;
		const secondDb = `${DATABASE_NAME}-b`;
		onTestFinished(async () => {
			await deleteDatabase(firstDb);
			await deleteDatabase(secondDb);
		});

		await new BergamotIndexedDBModelStorage(firstDb).set(EN_RU, model('first'));
		await new BergamotIndexedDBModelStorage(secondDb).set(EN_RU, model('second'));

		const first = await new BergamotIndexedDBModelStorage(firstDb).get(EN_RU);
		const second = await new BergamotIndexedDBModelStorage(secondDb).get(EN_RU);

		expect(decode(first!.model)).toBe('first:model');
		expect(decode(second!.model)).toBe('second:model');
		expect(await new BergamotIndexedDBModelStorage(secondDb).list()).toEqual([EN_RU]);
	});

	test('stored buffers are copies independent of callers', async () => {
		const storage = new BergamotIndexedDBModelStorage(DATABASE_NAME);
		const source = model('v1');
		await storage.set(EN_RU, source);

		new Uint8Array(source.model).fill(0);
		const firstRead = await storage.get(EN_RU);
		expect(decode(firstRead!.model)).toBe('v1:model');

		new Uint8Array(firstRead!.model).fill(1);
		expect(decode((await storage.get(EN_RU))!.model)).toBe('v1:model');
	});
});
