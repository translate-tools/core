import { Worker } from 'node:worker_threads';

import { downloadModelsInCache } from '../../__tests__/cache';
import { createCachedTestModelProvider } from '../../__tests__/modelSources';
import { createTestNodeWorker } from '../../__tests__/nodeWorker';
import { TranslationDirection } from '../../types';

import { BergamotNodeWorkerEngine } from './BergamotNodeWorkerEngine';

vi.setConfig({
	// https://vitest.dev/config/restoremocks
	restoreMocks: true,
});

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const HELLO_EN = 'Hello world';
const CYRILLIC_PATTERN = /привет|здравствуй|мир/;

beforeAll(() => downloadModelsInCache([{ from: 'en', to: 'ru' }]), 180_000);

describe('BergamotNodeWorkerEngine', () => {
	const { modelProvider } = createCachedTestModelProvider();

	let engine: BergamotNodeWorkerEngine;

	beforeAll(async () => {
		engine = new BergamotNodeWorkerEngine({ createWorker: createTestNodeWorker });

		await engine.initialize();

		const buffers = await modelProvider.getModel(EN_RU);

		await engine.loadTranslationModels([{ direction: EN_RU, buffers }]);
	});

	afterAll(async () => {
		await engine.dispose();
	});

	test('Translates English to Russian on a real worker thread', async () => {
		const [result] = await engine.translate({
			models: [EN_RU],
			texts: [{ text: HELLO_EN, html: false }],
		});

		expect(typeof result?.target.text).toBe('string');
		expect(result?.target.text.toLowerCase()).toMatch(CYRILLIC_PATTERN);
	});

	test('dispose() terminates the thread and rejects subsequent calls', async () => {
		const terminateSpy = vi.spyOn(Worker.prototype, 'terminate');
		expect(terminateSpy).not.toHaveBeenCalledOnce();

		const disposable = new BergamotNodeWorkerEngine({
			createWorker: createTestNodeWorker,
		});

		await disposable.initialize();
		await disposable.dispose();

		// dispose() awaits terminate(), which Node resolves once the worker
		// has exited — resolving it proves the thread is gone; the spy proves
		// the engine called it exactly once. A leaked ref'd worker would also
		// hang this suite, so completing it guards against handle leaks.
		expect(terminateSpy).toHaveBeenCalledOnce();

		const notInitialized = /not initialized/;

		// Both methods throw synchronously when uninitialized (the same
		// contract as the browser adapter's getRemoteEngine), so assert the
		// throw rather than a rejected promise.
		expect(() =>
			disposable.translate({
				models: [EN_RU],
				texts: [{ text: HELLO_EN, html: false }],
			}),
		).toThrow(notInitialized);

		expect(() => disposable.hasTranslationModel(EN_RU)).toThrow(notInitialized);
	});
});
