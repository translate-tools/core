import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import { basicFetcher } from '../../utils/fetcher/basicFetcher';

import {
	BergamotEngine,
	BergamotModelRouter,
	BergamotTranslator,
	CachedBergamotModelProvider,
	MemoryModelStorage,
	RegistryBergamotModelProvider,
	WorkerBergamotEngine,
} from '.';
import {
	DEFAULT_MOZILLA_REGISTRY_URL,
	MozillaBergamotRegistryProvider,
} from './model/registry/MozillaBergamotRegistryProvider';

const createBrowserModelProvider = () => {
	const storage = new MemoryModelStorage();
	const registryProvider = new MozillaBergamotRegistryProvider(basicFetcher, {
		registryUrl: DEFAULT_MOZILLA_REGISTRY_URL,
		architecturePriority: ['base', 'base-memory', 'tiny'],
	});
	const modelProvider = new RegistryBergamotModelProvider({
		registryProvider,
		fetcher: basicFetcher,
	});
	return new CachedBergamotModelProvider(modelProvider, storage);
};

describe('BergamotTranslator (Browser)', () => {
	const modelProvider = createBrowserModelProvider();
	const router = new BergamotModelRouter({ pivotLanguage: 'en' });

	test('Translates in browser main thread using BergamotEngine', async () => {
		const engine = new BergamotEngine();
		const translator = new BergamotTranslator({
			engine,
			modelProvider,
			router,
			engineOptions: { wasmUrl },
		});

		try {
			const translation = await translator.translate('Hello world', 'en', 'ru');

			expect(typeof translation).toBe('string');
			expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		} finally {
			await translator.dispose();
		}
	}, 120_000);

	test('Lazily spawns a real Web Worker via Comlink and translates off the main thread', async () => {
		const createWorkerSpy = vi.fn(
			() =>
				new Worker(
					new URL('./engine/worker/bergamot.worker.ts', import.meta.url),
					{ type: 'module' },
				),
		);

		const engine = new WorkerBergamotEngine({
			createWorker: createWorkerSpy,
		});
		const translator = new BergamotTranslator({
			engine,
			modelProvider,
			router,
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
	}, 120_000);
});
