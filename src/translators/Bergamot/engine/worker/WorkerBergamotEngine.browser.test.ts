import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	CachedBergamotModelProvider,
	MemoryModelStorage,
	RegistryBergamotModelProvider,
} from '../..';

import { WorkerBergamotEngine } from './WorkerBergamotEngine';

const modelProvider = new CachedBergamotModelProvider(
	new RegistryBergamotModelProvider(),
	new MemoryModelStorage(),
);

const EN_RU = { from: 'en', to: 'ru' };

beforeAll(() => modelProvider.getModel(EN_RU), 180_000);

describe('WorkerBergamotEngine', () => {
	test('Lazily spawns a real Web Worker and translates off the main thread', async () => {
		const createWorkerSpy = vi.fn(
			() =>
				new Worker(new URL('./bergamot.worker.ts', import.meta.url), {
					type: 'module',
				}),
		);
		const engine = new WorkerBergamotEngine(createWorkerSpy);
		onTestFinished(() => engine.dispose());

		expect(createWorkerSpy).not.toHaveBeenCalled();

		await engine.initialize({ wasmUrl });
		expect(createWorkerSpy).toHaveBeenCalledTimes(1);

		const buffers = await modelProvider.getModel(EN_RU);
		await engine.loadTranslationModel(EN_RU, buffers);

		const [result] = await engine.translate({
			models: [EN_RU],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(result?.target.text.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		expect(createWorkerSpy).toHaveBeenCalledTimes(1);
	});
});
