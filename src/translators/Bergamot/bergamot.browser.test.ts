import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	BergamotEngine,
	BergamotTranslator,
	CachedBergamotModelProvider,
	MemoryModelStorage,
	RegistryBergamotModelProvider,
} from '.';
import { WorkerBergamotEngine } from './browser';

const createBrowserModelProvider = () =>
	new CachedBergamotModelProvider(
		new RegistryBergamotModelProvider(),
		new MemoryModelStorage(),
	);

const modelProvider = createBrowserModelProvider();

beforeAll(async () => {
	await modelProvider.getModel({ from: 'en', to: 'ru' });
}, 180_000);

describe('BergamotTranslator (Browser)', () => {
	test('Translates in browser main thread using BergamotEngine', async () => {
		const engine = new BergamotEngine();
		const translator = new BergamotTranslator(engine, {
			modelProvider,
			engineOptions: { wasmUrl },
		});

		try {
			const translation = await translator.translate('Hello world', 'en', 'ru');

			expect(typeof translation).toBe('string');
			expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		} finally {
			await translator.dispose();
		}
	});

	test('Lazily spawns a real Web Worker via Comlink and translates off the main thread', async () => {
		const createWorkerSpy = vi.fn(
			() =>
				new Worker(
					new URL('./engine/worker/bergamot.worker.ts', import.meta.url),
					{ type: 'module' },
				),
		);

		const engine = new WorkerBergamotEngine(createWorkerSpy);
		const translator = new BergamotTranslator(engine, {
			modelProvider,
			engineOptions: { wasmUrl },
		});

		// Worker must NOT be spawned until an async translation call initializes the engine
		expect(createWorkerSpy).not.toHaveBeenCalled();

		try {
			const single = await translator.translate('Hello world', 'en', 'ru');
			expect(createWorkerSpy).toHaveBeenCalledTimes(1);
			expect(single.toLowerCase()).toMatch(/привет|здравствуй|мир/);

			const batch = await translator.translateBatch(
				['Hello world', 'Good morning'],
				'en',
				'ru',
			);

			expect(batch).toHaveLength(2);
			expect(batch[0]?.toLowerCase()).toMatch(/привет|здравствуй|мир/);
			expect(batch[1]?.toLowerCase()).toMatch(/доброе|утро/);
			// Still reusing the same single worker instance
			expect(createWorkerSpy).toHaveBeenCalledTimes(1);
		} finally {
			await translator.dispose();
		}
	});
});
