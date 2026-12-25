import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import {
	BergamotCachedModelProvider,
	BergamotMemoryModelStorage,
	BergamotRegistryModelProvider,
} from '../..';

import { BergamotWebWorkerEngine } from './BergamotWebWorkerEngine';

const modelProvider = new BergamotCachedModelProvider(
	new BergamotRegistryModelProvider(),
	new BergamotMemoryModelStorage(),
);

const EN_RU = { from: 'en', to: 'ru' };

beforeAll(() => modelProvider.getModel(EN_RU), 180_000);

describe('BergamotWebWorkerEngine', () => {
	test('Lazily spawns a real Web Worker and translates off the main thread', async () => {
		const createWorkerSpy = vi.fn(
			() =>
				new Worker(new URL('./bergamot.web-worker.ts', import.meta.url), {
					type: 'module',
				}),
		);
		const engine = new BergamotWebWorkerEngine(createWorkerSpy);
		onTestFinished(() => engine.dispose());

		expect(createWorkerSpy).not.toHaveBeenCalled();

		await engine.initialize({ wasmUrl });
		expect(createWorkerSpy).toHaveBeenCalledTimes(1);

		const buffers = await modelProvider.getModel(EN_RU);
		await engine.loadTranslationModels([{ direction: EN_RU, buffers }]);

		const [result] = await engine.translate({
			models: [EN_RU],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(result?.target.text.toLowerCase()).toMatch(/привет|здравствуй|мир/);
		expect(createWorkerSpy).toHaveBeenCalledTimes(1);
	});
});
