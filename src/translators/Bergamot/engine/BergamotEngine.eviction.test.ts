import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';
import {
	createTrackedWasmModuleLoader,
	getModelBuffersByteLength,
} from '../__tests__/wasmTracking';
import { ModelBuffers, TranslationDirection } from '../types';

import { BergamotEngine } from './BergamotEngine';
import { BergamotLruModelResidencyManager } from './BergamotLruModelResidencyManager';
import { BergamotModelCapacityError } from './BergamotModelCapacityError';
import { BergamotModelNotLoadedError } from './BergamotModelNotLoadedError';

vi.setConfig({
	// Real WASM boots and model loads per scenario; downloads happen once.
	testTimeout: 120_000,
});

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'tr', to: 'en' },
			{ from: 'en', to: 'tr' },
		]),
	180_000,
);

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const TR_EN: TranslationDirection = { from: 'tr', to: 'en' };
const EN_TR: TranslationDirection = { from: 'en', to: 'tr' };

type LoadCandidate = {
	direction: TranslationDirection;
	buffers: ModelBuffers;
	sizeBytes: number;
};

let candidatesPromise: Promise<LoadCandidate[]> | null = null;

const getCandidates = (): Promise<LoadCandidate[]> => {
	if (!candidatesPromise) {
		candidatesPromise = (async () => {
			const { modelProvider } = createCachedTestModelProvider();
			const candidates = await Promise.all(
				[EN_RU, TR_EN, EN_TR].map(async (direction) => {
					const buffers = await modelProvider.getModel(direction);
					return {
						direction,
						buffers,
						sizeBytes: getModelBuffersByteLength(buffers),
					};
				}),
			);

			return candidates.sort((a, b) => a.sizeBytes - b.sizeBytes);
		})();
	}

	return candidatesPromise;
};

const createTrackedEngine = (residency?: BergamotLruModelResidencyManager) => {
	const tracker = createTrackedWasmModuleLoader();
	const engine = new BergamotEngine({
		wasmModuleLoader: tracker.wasmModuleLoader,
		...(residency ? { modelResidency: residency } : {}),
	});

	return { tracker, engine };
};

const expectLiveBytesWithinBudget = (
	tracker: ReturnType<typeof createTrackedWasmModuleLoader>,
	residency: BergamotLruModelResidencyManager,
	limitBytes: number,
): void => {
	const [generation] = tracker.generations;

	expect(generation.liveBytes).toBe(residency.getStatus().usedBytes);
	expect(generation.liveBytes).toBeLessThanOrEqual(limitBytes);
	expect(generation.peakBytes).toBeLessThanOrEqual(limitBytes);
};

describe('BergamotEngine eviction', () => {
	test('rejects a model larger than the budget without allocating or evicting', async () => {
		const candidates = await getCandidates();
		const largest = candidates[candidates.length - 1];
		const limitBytes = largest.sizeBytes - 1;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		const error = await engine
			.loadTranslationModels([
				{ direction: largest.direction, buffers: largest.buffers },
			])
			.catch((reason: unknown) => reason);

		expect(error).toBeInstanceOf(BergamotModelCapacityError);
		if (error instanceof BergamotModelCapacityError) {
			expect(error.code).toBe('BERGAMOT_MODEL_CAPACITY_EXCEEDED');
			expect(error.limitBytes).toBe(limitBytes);
			expect(error.usedBytes).toBe(0);
			expect(error.incomingBytes).toBe(largest.sizeBytes);
		}

		expect(residency.getStatus()).toEqual({
			limitBytes,
			usedBytes: 0,
			residents: [],
		});
		expect(await engine.hasTranslationModel(largest.direction)).toBe(false);
		expect(tracker.generations[0].allocatedBytes).toBe(0);
		expect(tracker.generations[0].models).toHaveLength(0);
	});

	test('keeps a protected resident intact when the incoming model cannot fit', async () => {
		const candidates = await getCandidates();
		const [, medium, large] = candidates;
		const residency = new BergamotLruModelResidencyManager({
			limitBytes: large.sizeBytes,
		});
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: large.direction, buffers: large.buffers },
		]);

		await expect(
			engine.loadTranslationModels(
				[{ direction: medium.direction, buffers: medium.buffers }],
				{ protectedDirections: [large.direction] },
			),
		).rejects.toBeInstanceOf(BergamotModelCapacityError);

		expect(await engine.hasTranslationModel(large.direction)).toBe(true);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(false);
		expect(residency.getStatus().residents).toEqual([
			{ direction: large.direction, sizeBytes: large.sizeBytes },
		]);
		expect(tracker.generations[0].allocatedBytes).toBe(large.sizeBytes);
		expect(tracker.generations[0].models).toHaveLength(1);
	});

	test('evicts an older model to admit a new one within the budget', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const limitBytes = Math.max(small.sizeBytes, medium.sizeBytes);
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(residency.getStatus()).toEqual({
			limitBytes,
			usedBytes: medium.sizeBytes,
			residents: [{ direction: medium.direction, sizeBytes: medium.sizeBytes }],
		});
		expect(() =>
			engine.translate({
				models: [small.direction],
				texts: [{ text: 'Hello world', html: false }],
			}),
		).toThrow(BergamotModelNotLoadedError);

		const [generation] = tracker.generations;
		expect(generation.models).toHaveLength(2);
		expect(generation.models[0].deleteCalls).toBe(1);
		expect(generation.models[1].deleteCalls).toBe(0);
		expectLiveBytesWithinBudget(tracker, residency, limitBytes);
	});

	test('preserves a protected model while evicting another', async () => {
		const candidates = await getCandidates();
		const [small, medium, large] = candidates;
		const limitBytes = large.sizeBytes + medium.sizeBytes;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: large.direction, buffers: large.buffers },
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels(
			[{ direction: medium.direction, buffers: medium.buffers }],
			{ protectedDirections: [large.direction] },
		);

		expect(await engine.hasTranslationModel(large.direction)).toBe(true);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(residency.getStatus().usedBytes).toBe(large.sizeBytes + medium.sizeBytes);
		expectLiveBytesWithinBudget(tracker, residency, limitBytes);
	});

	test('admits a batch together and rejects an oversized batch with zero allocations', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const limitBytes = small.sizeBytes + medium.sizeBytes;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(true);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(residency.getStatus().usedBytes).toBe(limitBytes);
		expectLiveBytesWithinBudget(tracker, residency, limitBytes);

		const tight = new BergamotLruModelResidencyManager({
			limitBytes: Math.max(small.sizeBytes, medium.sizeBytes),
		});
		const tightTracked = createTrackedEngine(tight);
		onTestFinished(() => tightTracked.engine.dispose());
		await tightTracked.engine.initialize();

		await expect(
			tightTracked.engine.loadTranslationModels([
				{ direction: small.direction, buffers: small.buffers },
				{ direction: medium.direction, buffers: medium.buffers },
			]),
		).rejects.toBeInstanceOf(BergamotModelCapacityError);

		expect(await tightTracked.engine.hasTranslationModel(small.direction)).toBe(
			false,
		);
		expect(tightTracked.tracker.generations[0].allocatedBytes).toBe(0);
		expect(tight.getStatus().usedBytes).toBe(0);
	});

	test('rejects duplicate directions in one batch before allocating', async () => {
		const candidates = await getCandidates();
		const [small] = candidates;
		const residency = new BergamotLruModelResidencyManager({
			limitBytes: small.sizeBytes * 2,
		});
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		await expect(
			engine.loadTranslationModels([
				{ direction: small.direction, buffers: small.buffers },
				{ direction: small.direction, buffers: small.buffers },
			]),
		).rejects.toThrow(/Duplicate translation model direction/);

		expect(tracker.generations[0].allocatedBytes).toBe(0);
		expect(residency.getStatus().usedBytes).toBe(0);
	});
});

describe('BergamotEngine eviction lifecycle', () => {
	test('frees a replaced same-direction model before allocating the new copy', async () => {
		const candidates = await getCandidates();
		const [small] = candidates;
		const limitBytes = small.sizeBytes;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);

		const [generation] = tracker.generations;
		expect(generation.models).toHaveLength(2);
		expect(generation.models[0].deleteCalls).toBe(1);
		expect(generation.models[1].deleteCalls).toBe(0);
		expect(residency.getStatus().usedBytes).toBe(small.sizeBytes);
		expectLiveBytesWithinBudget(tracker, residency, limitBytes);
	});

	test('freeTranslationModels releases listed residents and ignores unknown ones', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const limitBytes = small.sizeBytes + medium.sizeBytes;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		await engine.freeTranslationModels([small.direction, { from: 'zz', to: 'qq' }]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(residency.getStatus().usedBytes).toBe(medium.sizeBytes);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(1);

		await engine.freeTranslationModels([medium.direction, medium.direction]);
		expect(residency.getStatus().usedBytes).toBe(0);
		expect(tracker.generations[0].models[1].deleteCalls).toBe(1);
		expectLiveBytesWithinBudget(tracker, residency, limitBytes);
	});

	test('initialize resets residency accounting and disposes old handles', async () => {
		const candidates = await getCandidates();
		const [small] = candidates;
		const residency = new BergamotLruModelResidencyManager({
			limitBytes: small.sizeBytes,
		});
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);

		await engine.initialize();

		expect(residency.getStatus().usedBytes).toBe(0);
		expect(residency.getStatus().residents).toEqual([]);
		expect(tracker.generations).toHaveLength(2);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(1);
		expect(tracker.generations[0].liveBytes).toBe(0);
	});

	test('dispose clears residency and releases all model handles', async () => {
		const candidates = await getCandidates();
		const [small] = candidates;
		const residency = new BergamotLruModelResidencyManager({
			limitBytes: small.sizeBytes,
		});
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);

		await engine.dispose();

		expect(residency.getStatus().usedBytes).toBe(0);
		expect(residency.getStatus().residents).toEqual([]);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(1);
		expect(tracker.generations[0].liveBytes).toBe(0);

		await engine.dispose();
		expect(tracker.generations[0].models[0].deleteCalls).toBe(1);
	});

	test('honours maxLoadedModelBytes from initialize options with the default manager', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const limitBytes = Math.max(small.sizeBytes, medium.sizeBytes);
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({
			wasmModuleLoader: tracker.wasmModuleLoader,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize({ maxLoadedModelBytes: limitBytes });
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(tracker.generations[0].liveBytes).toBe(medium.sizeBytes);
		expect(tracker.generations[0].peakBytes).toBeLessThanOrEqual(limitBytes);
	});

	test('treats an invalid maxLoadedModelBytes as unlimited', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({
			wasmModuleLoader: tracker.wasmModuleLoader,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize({ maxLoadedModelBytes: Number.NaN });
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(true);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(tracker.generations[0].liveBytes).toBe(small.sizeBytes + medium.sizeBytes);
	});

	test('rewrites the built-in policy budget on re-initialization', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({
			wasmModuleLoader: tracker.wasmModuleLoader,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize({
			maxLoadedModelBytes: small.sizeBytes + medium.sizeBytes,
		});
		await engine.initialize({
			maxLoadedModelBytes: Math.max(small.sizeBytes, medium.sizeBytes),
		});
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(tracker.generations[1].liveBytes).toBe(medium.sizeBytes);
	});

	test('maxLoadedModelBytes rewrites the policy configured at construction', async () => {
		const candidates = await getCandidates();
		const [small, medium] = candidates;
		const limitBytes = Math.max(small.sizeBytes, medium.sizeBytes);
		const residency = new BergamotLruModelResidencyManager();
		const { engine, tracker } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize({ maxLoadedModelBytes: limitBytes });
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: medium.direction, buffers: medium.buffers },
		]);

		expect(await engine.hasTranslationModel(small.direction)).toBe(false);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(true);
		expect(residency.getStatus().usedBytes).toBe(0);
		expect(tracker.generations[0].liveBytes).toBe(medium.sizeBytes);
		expect(tracker.generations[0].peakBytes).toBeLessThanOrEqual(limitBytes);
	});

	test('records translation usage so a recently used model is evicted last', async () => {
		const candidates = await getCandidates();
		const [small, medium, large] = candidates;
		const limitBytes = large.sizeBytes + medium.sizeBytes;
		let tick = 0;
		const residency = new BergamotLruModelResidencyManager({
			limitBytes,
			now: () => {
				tick += 1;
				return tick;
			},
		});
		const { engine } = createTrackedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([
			{ direction: large.direction, buffers: large.buffers },
		]);
		await engine.loadTranslationModels([
			{ direction: medium.direction, buffers: medium.buffers },
		]);
		await engine.translate({
			models: [large.direction],
			texts: [{ text: 'Hello world', html: false }],
		});
		await engine.loadTranslationModels([
			{ direction: small.direction, buffers: small.buffers },
		]);

		expect(await engine.hasTranslationModel(large.direction)).toBe(true);
		expect(await engine.hasTranslationModel(medium.direction)).toBe(false);
		expect(await engine.hasTranslationModel(small.direction)).toBe(true);
	});
});
