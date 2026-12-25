import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';

import { BergamotEngine } from './BergamotEngine';

vi.setConfig({
	// Covers WASM boot and loading cached models without per-test download waits.
	testTimeout: 120_000,
});

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'tr', to: 'en' },
		]),
	180_000,
);

const SHARED_DIRECTION = { from: 'en', to: 'ru' };

const createEngineWithProvider = () => {
	const { modelProvider } = createCachedTestModelProvider();

	return { engine: new BergamotEngine(), modelProvider };
};

describe('BergamotEngine translation-cache consistency', () => {
	// Hypothesis under attack: with cacheSize > 0, BlockingService could serve
	// results computed against a FREED model after swapping models under an
	// unchanged input. Cyrillic-script assertions detect stale serving without
	// needing an external oracle: the swapped-in tr->en output must stay Latin.
	const INPUT = 'Hello world';
	const CYRILLIC = /[\u0400-\u04FF]/;

	test('Never serves stale results after swapping models', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize({ cacheSize: 64 });

		const russian = { from: 'en', to: 'ru' };
		const english = { from: 'tr', to: 'en' };

		await engine.loadTranslationModels([
			{ direction: russian, buffers: await modelProvider.getModel(russian) },
		]);

		const [firstRun] = await engine.translate({
			models: [russian],
			texts: [{ text: INPUT, html: false }],
		});

		// Sanity premise: the en->ru model must actually produce Cyrillic,
		// otherwise the whole experiment proves nothing.
		expect(firstRun.target.text).toMatch(CYRILLIC);

		await engine.freeTranslationModels([russian]);
		await engine.loadTranslationModels([
			{ direction: english, buffers: await modelProvider.getModel(english) },
		]);

		const secondRun = await engine.translate({
			models: [english],
			texts: [{ text: INPUT, html: false }],
		});
		const thirdRun = await engine.translate({
			models: [english],
			texts: [{ text: INPUT, html: false }],
		});

		// Stale serving would replay the Cyrillic result under the new model.
		expect(thirdRun[0].target.text).not.toMatch(CYRILLIC);
		expect(thirdRun[0].target.text).toBe(secondRun[0].target.text);
	});
});

describe('BergamotEngine loaded-model buffer independence', () => {
	test('Zeroing source buffers never changes loaded-model output', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const buffers = await modelProvider.getModel(SHARED_DIRECTION);

		await engine.loadTranslationModels([{ direction: SHARED_DIRECTION, buffers }]);

		const baseline = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false }],
		});

		// Load must copy, not alias: destroy every source byte and demand the
		// already-loaded model still translates identically.
		const zeroFill = (buffer: ArrayBuffer | null) => {
			if (buffer !== null) {
				new Uint8Array(buffer).fill(0);
			}
		};

		zeroFill(buffers.model);
		zeroFill(buffers.shortlist);
		buffers.vocabs.forEach(zeroFill);
		zeroFill(buffers.qualityModel);

		const afterZeroing = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(afterZeroing).toEqual(baseline);
	});
});

describe('BergamotEngine degenerate route arrays', () => {
	test('Survives self-pivoting routes and stays healthy afterwards', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		await engine.loadTranslationModels([
			{
				direction: SHARED_DIRECTION,
				buffers: await modelProvider.getModel(SHARED_DIRECTION),
			},
		]);

		// Outcome deliberately tolerated (resolved garbage or clean rejection):
		// route semantics are undecided, but the engine must survive either.
		try {
			await engine.translate({
				models: [SHARED_DIRECTION, SHARED_DIRECTION],
				texts: [{ text: 'Hello world', html: false }],
			});
		} catch {
			// Rejection is an acceptable outcome for now.
		}

		// Frozen invariant: a normal translate afterwards still yields Russian.
		const recovery = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(recovery[0].target.text).toMatch(/[\u0400-\u04FF]/);
	});
});

describe('BergamotEngine concurrent initialization', () => {
	test('Handles parallel initialize calls with consistent post-state', async () => {
		const { engine, modelProvider } = createEngineWithProvider();
		onTestFinished(() => engine.dispose());

		const settled = await Promise.allSettled([
			engine.initialize(),
			engine.initialize(),
		]);

		// Whichever generation wins, neither call may reject nor leave the
		// engine unusable afterwards.
		settled.forEach((result) => expect(result.status).toBe('fulfilled'));

		await engine.loadTranslationModels([
			{
				direction: SHARED_DIRECTION,
				buffers: await modelProvider.getModel(SHARED_DIRECTION),
			},
		]);

		const results = await engine.translate({
			models: [SHARED_DIRECTION],
			texts: [{ text: 'Hello world', html: false }],
		});

		expect(results[0].target.text).toMatch(/[\u0400-\u04FF]/);
	});
});
