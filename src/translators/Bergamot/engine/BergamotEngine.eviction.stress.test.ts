import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';
import {
	createTrackedWasmModuleLoader,
	getModelBuffersByteLength,
} from '../__tests__/wasmTracking';
import { ModelBuffers, TranslationDirection } from '../types';

import { BergamotEngine } from './BergamotEngine';
import { BergamotLruModelResidencyManager } from './BergamotLruModelResidencyManager';

vi.setConfig({
	// Repeated real model loads and evictions are the baseline workload here.
	testTimeout: 240_000,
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

const DIRECTIONS: TranslationDirection[] = [
	{ from: 'en', to: 'ru' },
	{ from: 'tr', to: 'en' },
	{ from: 'en', to: 'tr' },
];

type Candidate = {
	direction: TranslationDirection;
	buffers: ModelBuffers;
	sizeBytes: number;
};

let candidatesPromise: Promise<Candidate[]> | null = null;

const getCandidates = (): Promise<Candidate[]> => {
	if (!candidatesPromise) {
		candidatesPromise = (async () => {
			const { modelProvider } = createCachedTestModelProvider();
			const candidates = await Promise.all(
				DIRECTIONS.map(async (direction) => {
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

describe('BergamotEngine eviction stress', () => {
	const ITERATIONS = 8;

	test('keeps live WASM bytes at or below the budget across eviction thrash', async () => {
		const candidates = await getCandidates();
		const [small, medium, large] = candidates;
		const limitBytes = large.sizeBytes + medium.sizeBytes;
		const residency = new BergamotLruModelResidencyManager({ limitBytes });
		const tracker = createTrackedWasmModuleLoader();
		const engine = new BergamotEngine({
			wasmModuleLoader: tracker.wasmModuleLoader,
			modelResidency: residency,
		});
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
			for (const model of [large, small, medium]) {
				await engine.loadTranslationModels([
					{ direction: model.direction, buffers: model.buffers },
				]);

				const [generation] = tracker.generations;
				const status = residency.getStatus();
				const residentTotal = status.residents.reduce(
					(total, resident) => total + resident.sizeBytes,
					0,
				);

				expect(status.usedBytes).toBe(residentTotal);
				expect(status.usedBytes).toBe(generation.liveBytes);
				expect(status.usedBytes).toBeLessThanOrEqual(limitBytes);
				expect(generation.peakBytes).toBeLessThanOrEqual(limitBytes);

				for (const candidate of candidates) {
					const resident = status.residents.some(
						(entry) =>
							entry.direction.from === candidate.direction.from &&
							entry.direction.to === candidate.direction.to,
					);

					expect(await engine.hasTranslationModel(candidate.direction)).toBe(
						resident,
					);
				}
			}
		}

		await engine.freeTranslationModels([
			small.direction,
			medium.direction,
			large.direction,
		]);
		expect(residency.getStatus().usedBytes).toBe(0);
		expect(tracker.generations[0].liveBytes).toBe(0);
	});
});
