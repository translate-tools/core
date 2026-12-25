import { vol } from 'memfs';

import { ModelBuffers } from '../../types';

import { BergamotFileSystemModelStorage } from './BergamotFileSystemModelStorage';

type NodeFsPromises = typeof import('node:fs/promises');

const hooks = vi.hoisted(() => {
	const createGate = () => {
		let markReached!: () => void;
		let release!: () => void;

		return {
			reached: new Promise<void>((resolve) => {
				markReached = resolve;
			}),
			releasePromise: new Promise<void>((resolve) => {
				release = resolve;
			}),
			markReached: () => markReached(),
			release: () => release(),
		};
	};

	return {
		mode: 'normal' as
			| 'normal'
			| 'pause-meta'
			| 'pause-first-meta'
			| 'fail-model'
			| 'fail-meta'
			| 'fail-vocab-1'
			| 'fail-vocab-2',
		metaPaused: false,
		gate: createGate(),
		createGate,
	};
});

vi.mock('node:fs/promises', async () => {
	const { fs } = await import('memfs');
	const base = (fs as unknown as { promises: NodeFsPromises }).promises;

	const writeFile = async (path: string, data: string | Uint8Array) => {
		const pathName = String(path);

		// Emulate an interrupted write: half of the buffer reached the disk.
		if (hooks.mode === 'fail-model' && pathName.endsWith('model.bin')) {
			const bytes =
				typeof data === 'string' ? new TextEncoder().encode(data) : data;
			await base.writeFile(
				pathName,
				bytes.slice(0, Math.ceil(bytes.byteLength / 2)),
			);
			throw new Error('disk write failed');
		}

		// Emulate metadata truncation followed by failure.
		if (hooks.mode === 'fail-meta' && pathName.includes('meta.json')) {
			await base.writeFile(pathName, '');
			throw new Error('disk write failed');
		}

		// Emulate failure while writing a specific vocab file.
		if (
			(hooks.mode === 'fail-vocab-1' && pathName.endsWith('vocab-1.bin')) ||
			(hooks.mode === 'fail-vocab-2' && pathName.endsWith('vocab-2.bin'))
		) {
			throw new Error('disk write failed');
		}

		// Hold the write right before metadata is written.
		if (hooks.mode === 'pause-meta' && pathName.includes('meta.json')) {
			hooks.gate.markReached();
			await hooks.gate.releasePromise;
		}

		// Hold only the first metadata write; later writers pass through.
		if (hooks.mode === 'pause-first-meta' && pathName.includes('meta.json')) {
			if (!hooks.metaPaused) {
				hooks.metaPaused = true;
				hooks.gate.markReached();
				await hooks.gate.releasePromise;
			}
		}

		await base.writeFile(pathName, data);
	};

	return { ...base, writeFile };
});

const CACHE_DIR = '/cache';
const DIRECTION = { from: 'en', to: 'ru' };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toArrayBuffer = (text: string): ArrayBuffer => {
	const encoded = encoder.encode(text);
	const buffer = new ArrayBuffer(encoded.byteLength);
	new Uint8Array(buffer).set(encoded);
	return buffer;
};

const createBuffers = (tag: string, vocabCount: number): ModelBuffers => ({
	model: toArrayBuffer(`${tag}:model`),
	shortlist: toArrayBuffer(`${tag}:shortlist`),
	vocabs: Array.from({ length: vocabCount }, () => toArrayBuffer(`${tag}:vocab`)),
	qualityModel: null,
	config: { tag },
});

const reset = () => {
	vol.reset();
	hooks.mode = 'normal';
	hooks.metaPaused = false;
	hooks.gate = hooks.createGate();
};

const cleanup = () => {
	hooks.gate.release();
	reset();
};

describe('BergamotFileSystemModelStorage', () => {
	test('a failed write must not corrupt the stored model', async () => {
		reset();
		onTestFinished(cleanup);

		await new BergamotFileSystemModelStorage(CACHE_DIR).set(
			DIRECTION,
			createBuffers('v1', 1),
		);

		hooks.mode = 'fail-vocab-1';

		const results = await Promise.allSettled(
			Array.from({ length: 4 }, () =>
				new BergamotFileSystemModelStorage(CACHE_DIR).set(
					DIRECTION,
					createBuffers('v2', 2),
				),
			),
		);
		expect(results.every((result) => result.status === 'rejected')).toBe(true);
		hooks.mode = 'normal';

		const snapshot = await new BergamotFileSystemModelStorage(CACHE_DIR).get(
			DIRECTION,
		);

		expect({
			model: decoder.decode(snapshot!.model),
			shortlist: decoder.decode(snapshot!.shortlist),
			vocab: decoder.decode(snapshot!.vocabs[0]),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v1:model',
			shortlist: 'v1:shortlist',
			vocab: 'v1:vocab',
			config: 'v1',
		});
	});

	test('an interrupted write must not expose a partially written buffer', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, createBuffers('v1', 1));

		hooks.mode = 'fail-model';
		await expect(storage.set(DIRECTION, createBuffers('v2', 1))).rejects.toThrow(
			'disk write failed',
		);
		hooks.mode = 'normal';

		const snapshot = await storage.get(DIRECTION);

		expect({
			model: decoder.decode(snapshot!.model),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v1:model',
			config: 'v1',
		});
	});

	test('a failed metadata write must not erase the stored model', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, createBuffers('v1', 1));

		hooks.mode = 'fail-meta';
		await expect(storage.set(DIRECTION, createBuffers('v2', 1))).rejects.toThrow(
			'disk write failed',
		);
		hooks.mode = 'normal';

		const snapshot = await storage.get(DIRECTION);

		expect(snapshot === null ? 'model lost' : decoder.decode(snapshot.model)).toBe(
			'v1:model',
		);
	});

	test('a concurrent reader must not see a mixed snapshot', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, createBuffers('v1', 1));

		hooks.mode = 'pause-meta';
		const write = storage.set(DIRECTION, createBuffers('v2', 1));
		await hooks.gate.reached;

		const snapshot = await new BergamotFileSystemModelStorage(CACHE_DIR).get(
			DIRECTION,
		);

		hooks.gate.release();
		hooks.mode = 'normal';
		await write;

		expect({
			model: decoder.decode(snapshot!.model),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v1:model',
			config: 'v1',
		});
	});

	test('two successful concurrent writes must leave one complete version', async () => {
		reset();
		onTestFinished(cleanup);

		const a = new BergamotFileSystemModelStorage(CACHE_DIR);
		const b = new BergamotFileSystemModelStorage(CACHE_DIR);
		await a.set(DIRECTION, createBuffers('v1', 1));

		hooks.mode = 'pause-first-meta';
		const writeA = a.set(DIRECTION, createBuffers('v2', 1));
		await hooks.gate.reached;

		await b.set(DIRECTION, createBuffers('v3', 1));

		hooks.gate.release();
		hooks.mode = 'normal';
		await writeA;

		const snapshot = await a.get(DIRECTION);

		expect({
			model: decoder.decode(snapshot!.model),
			shortlist: decoder.decode(snapshot!.shortlist),
			vocab: decoder.decode(snapshot!.vocabs[0]),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v2:model',
			shortlist: 'v2:shortlist',
			vocab: 'v2:vocab',
			config: 'v2',
		});
	});

	test('shape change must not mix old vocab or quality buffers', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, {
			...createBuffers('v1', 2),
			qualityModel: toArrayBuffer('v1:quality'),
		});

		hooks.mode = 'pause-meta';
		const write = storage.set(DIRECTION, createBuffers('v2', 1));
		await hooks.gate.reached;

		const snapshot = await storage.get(DIRECTION);

		hooks.gate.release();
		hooks.mode = 'normal';
		await write;

		expect({
			model: decoder.decode(snapshot!.model),
			vocabs: snapshot!.vocabs.map((vocab) => decoder.decode(vocab)),
			quality: decoder.decode(snapshot!.qualityModel!),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v1:model',
			vocabs: ['v1:vocab', 'v1:vocab'],
			quality: 'v1:quality',
			config: 'v1',
		});
	});

	test('failed write must preserve old quality model and vocabs', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, {
			...createBuffers('v1', 2),
			qualityModel: toArrayBuffer('v1:quality'),
		});

		hooks.mode = 'fail-vocab-2';

		await expect(
			storage.set(DIRECTION, {
				...createBuffers('v2', 3),
				qualityModel: toArrayBuffer('v2:quality'),
			}),
		).rejects.toThrow();
		hooks.mode = 'normal';

		const snapshot = await storage.get(DIRECTION);

		expect({
			model: decoder.decode(snapshot!.model),
			shortlist: decoder.decode(snapshot!.shortlist),
			vocabs: snapshot!.vocabs.map((vocab) => decoder.decode(vocab)),
			quality: decoder.decode(snapshot!.qualityModel!),
			config: snapshot!.config?.['tag'],
		}).toEqual({
			model: 'v1:model',
			shortlist: 'v1:shortlist',
			vocabs: ['v1:vocab', 'v1:vocab'],
			quality: 'v1:quality',
			config: 'v1',
		});
	});

	test('has() must not claim a model is readable while get() returns corrupted data', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		await storage.set(DIRECTION, createBuffers('v1', 1));

		hooks.mode = 'fail-model';
		await expect(storage.set(DIRECTION, createBuffers('v2', 1))).rejects.toThrow(
			'disk write failed',
		);
		hooks.mode = 'normal';

		expect(await storage.has(DIRECTION)).toBe(true);

		const snapshot = await storage.get(DIRECTION);

		expect(decoder.decode(snapshot!.model)).toBe('v1:model');
	});

	test('different directions must not overwrite each other', async () => {
		reset();
		onTestFinished(cleanup);

		const storage = new BergamotFileSystemModelStorage(CACHE_DIR);
		const first = { from: 'zh-Hant', to: 'en' };
		const second = { from: 'zh', to: 'Hant-en' };

		await storage.set(first, createBuffers('first', 1));
		await storage.set(second, createBuffers('second', 1));

		const snapshot = await storage.get(first);

		expect(decoder.decode(snapshot!.model)).toBe('first:model');
		expect(await storage.list()).toEqual(expect.arrayContaining([first, second]));
	});
});
