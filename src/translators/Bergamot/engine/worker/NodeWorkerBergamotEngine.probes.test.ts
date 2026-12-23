import { downloadModelsInCache } from '../../__tests__/cache';
import { createCachedTestModelProvider } from '../../__tests__/modelSources';
import { createTestNodeWorker } from '../../__tests__/nodeWorker';
import { LanguagesDirection } from '../../types';

import { NodeWorkerBergamotEngine } from './NodeWorkerBergamotEngine';

vi.setConfig({
	// Real worker boot plus WASM initialization dominate this probe's baseline.
	testTimeout: 120_000,
});

const EN_RU: LanguagesDirection = { from: 'en', to: 'ru' };
const HELLO_EN = 'Hello world';

beforeAll(() => downloadModelsInCache([{ from: 'en', to: 'ru' }]), 180_000);

describe('NodeWorkerBergamotEngine responsiveness', () => {
	const { modelProvider } = createCachedTestModelProvider();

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

	test('Keeps the main event loop responsive during translation', async () => {
		let ticks = 0;
		const timer = setInterval(() => {
			ticks += 1;
		}, 1);
		onTestFinished(() => clearInterval(timer));

		const texts = Array.from({ length: 40 }, () => ({
			text: `${HELLO_EN} `.repeat(20),
			html: false,
		}));

		await engine.translate({ models: [EN_RU], texts });

		// An in-process synchronous WASM call would starve this timer entirely.
		expect(ticks).toBeGreaterThan(0);
	});
});
