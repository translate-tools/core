import { Worker } from 'node:worker_threads';

import {
	createCachedTestBergamotTranslator,
	createTestNodeWorker,
	downloadModelsInCache,
} from '../../__tests__/testUtils';
import { LanguagesDirection } from '../../types';

import { NodeWorkerBergamotEngine } from './NodeWorkerBergamotEngine';

vi.setConfig({
	// https://vitest.dev/config/restoremocks
	restoreMocks: true,
});

const EN_RU: LanguagesDirection = { from: 'en', to: 'ru' };
const HELLO_EN = 'Hello world';
const CYRILLIC_PATTERN = /привет|здравствуй|мир/;

beforeAll(async () => {
	await downloadModelsInCache([{ from: 'en', to: 'ru' }]);
}, 180_000);

describe('NodeWorkerBergamotEngine', () => {
	const { modelProvider } = createCachedTestBergamotTranslator();

	let engine: NodeWorkerBergamotEngine;

	beforeAll(async () => {
		engine = new NodeWorkerBergamotEngine({ createWorker: createTestNodeWorker });

		await engine.initialize();

		const buffers = await modelProvider.getModel(EN_RU);

		await engine.loadTranslationModel(EN_RU, buffers);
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

	test('Keeps the main event loop responsive during translation', async () => {
		let ticks = 0;
		const timer = setInterval(() => {
			ticks += 1;
		}, 1);

		try {
			const texts = Array.from({ length: 40 }, () => ({
				text: `${HELLO_EN} `.repeat(20),
				html: false,
			}));

			await engine.translate({ models: [EN_RU], texts });
		} finally {
			clearInterval(timer);
		}

		// An in-process synchronous WASM call would starve this timer entirely.
		expect(ticks).toBeGreaterThan(0);
	});

	test('dispose() terminates the thread and rejects subsequent calls', async () => {
		const terminateSpy = vi.spyOn(Worker.prototype, 'terminate');
		expect(terminateSpy).not.toHaveBeenCalledOnce();

		const disposable = new NodeWorkerBergamotEngine({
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
