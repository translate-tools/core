import { downloadModelsInCache } from '../../__tests__/cache';
import { createCachedTestModelProvider } from '../../__tests__/modelSources';
import { createTestNodeWorker } from '../../__tests__/nodeWorker';
import { getModelBuffersByteLength } from '../../__tests__/wasmTracking';
import { ModelBuffers, TranslationDirection } from '../../types';

import { BergamotNodeWorkerEngine } from './BergamotNodeWorkerEngine';

vi.setConfig({
	// Real worker boot plus WASM initialization dominate these specs.
	testTimeout: 120_000,
	restoreMocks: true,
});

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'tr', to: 'en' },
		]),
	180_000,
);

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const TR_EN: TranslationDirection = { from: 'tr', to: 'en' };

let buffersPromise: Promise<{ enRu: ModelBuffers; trEn: ModelBuffers }> | null = null;

const getBuffers = (): Promise<{ enRu: ModelBuffers; trEn: ModelBuffers }> => {
	if (!buffersPromise) {
		buffersPromise = (async () => {
			const { modelProvider } = createCachedTestModelProvider();
			const [enRu, trEn] = await Promise.all([
				modelProvider.getModel(EN_RU),
				modelProvider.getModel(TR_EN),
			]);

			return { enRu, trEn };
		})();
	}

	return buffersPromise;
};

describe('BergamotNodeWorkerEngine eviction', () => {
	test('evicts a resident model inside the worker when maxLoadedModelBytes is exceeded', async () => {
		const { enRu, trEn } = await getBuffers();
		const limitBytes = Math.max(
			getModelBuffersByteLength(enRu),
			getModelBuffersByteLength(trEn),
		);
		const engine = new BergamotNodeWorkerEngine({
			createWorker: createTestNodeWorker,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize({ maxLoadedModelBytes: limitBytes });
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);
		await engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(false);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(true);

		const [result] = await engine.translate({
			models: [TR_EN],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(typeof result.target.text).toBe('string');

		await engine.freeTranslationModels([TR_EN]);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(false);
	});

	test('rejects an oversized batch inside the worker without loading anything', async () => {
		const { enRu, trEn } = await getBuffers();
		const limitBytes = Math.max(
			getModelBuffersByteLength(enRu),
			getModelBuffersByteLength(trEn),
		);
		const engine = new BergamotNodeWorkerEngine({
			createWorker: createTestNodeWorker,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize({ maxLoadedModelBytes: limitBytes });

		await expect(
			engine.loadTranslationModels([
				{ direction: EN_RU, buffers: enRu },
				{ direction: TR_EN, buffers: trEn },
			]),
		).rejects.toThrow(/Cannot admit translation models/);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(false);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(false);
	});
});
