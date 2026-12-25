import wasmUrl from '@anylang/bergamot-wasm/wasm?url';

import { getModelBuffersByteLength } from '../../__tests__/wasmTracking';
import {
	BergamotCachedModelProvider,
	BergamotMemoryModelStorage,
	BergamotRegistryModelProvider,
} from '../..';

import { BergamotWebWorkerEngine } from './BergamotWebWorkerEngine';

vi.setConfig({
	// Real web-worker boot plus WASM initialization dominate this spec.
	testTimeout: 120_000,
});

const EN_RU = { from: 'en', to: 'ru' };
const TR_EN = { from: 'tr', to: 'en' };

const modelProvider = new BergamotCachedModelProvider(
	new BergamotRegistryModelProvider(),
	new BergamotMemoryModelStorage(),
);

beforeAll(
	() => Promise.all([modelProvider.getModel(EN_RU), modelProvider.getModel(TR_EN)]),
	180_000,
);

describe('BergamotWebWorkerEngine eviction', () => {
	test('evicts a resident model inside the worker when maxLoadedModelBytes is exceeded', async () => {
		const [enRu, trEn] = await Promise.all([
			modelProvider.getModel(EN_RU),
			modelProvider.getModel(TR_EN),
		]);
		const limitBytes = Math.max(
			getModelBuffersByteLength(enRu),
			getModelBuffersByteLength(trEn),
		);
		const engine = new BergamotWebWorkerEngine(
			() =>
				new Worker(new URL('./bergamot.web-worker.ts', import.meta.url), {
					type: 'module',
				}),
		);
		onTestFinished(() => engine.dispose());

		await engine.initialize({ wasmUrl, maxLoadedModelBytes: limitBytes });
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);
		await engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(false);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(true);

		const [result] = await engine.translate({
			models: [TR_EN],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(typeof result.target.text).toBe('string');
	});
});
