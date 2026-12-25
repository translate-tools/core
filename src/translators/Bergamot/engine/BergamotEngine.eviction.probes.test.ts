import { downloadModelsInCache } from '../__tests__/cache';
import { createCachedTestModelProvider } from '../__tests__/modelSources';
import {
	createTrackedWasmModuleLoader,
	getModelBuffersByteLength,
} from '../__tests__/wasmTracking';
import { ModelBuffers, TranslationDirection } from '../types';

import { BergamotEngine } from './BergamotEngine';
import { BergamotModelCapacityError } from './BergamotModelCapacityError';
import {
	BergamotModelAdmissionPlan,
	BergamotModelAdmissionRequest,
	BergamotModelFreedEvent,
	BergamotModelResidencyStatus,
	BergamotModelUsageEvent,
	BergamotResidentModel,
	IBergamotModelResidencyManager,
} from './types';

vi.setConfig({
	// Real WASM boots and model loads per scenario; downloads happen once.
	testTimeout: 120_000,
});

beforeAll(() => downloadModelsInCache([{ from: 'en', to: 'ru' }]), 180_000);

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const TR_EN: TranslationDirection = { from: 'tr', to: 'en' };

class ScriptedResidencyManager implements IBergamotModelResidencyManager {
	public readonly admissionRequests: BergamotModelAdmissionRequest[] = [];
	public readonly freedEvents: BergamotModelFreedEvent[] = [];
	public readonly loadedModels: BergamotResidentModel[] = [];
	public readonly usedEvents: BergamotModelUsageEvent[] = [];
	public readonly plans: BergamotModelAdmissionPlan[] = [];
	public capacityError: BergamotModelCapacityError | null = null;
	public resetCalls = 0;

	public planAdmission(
		request: BergamotModelAdmissionRequest,
	): BergamotModelAdmissionPlan {
		this.admissionRequests.push(request);

		if (this.capacityError) {
			throw this.capacityError;
		}

		return this.plans.shift() ?? { victims: [] };
	}

	public recordLoaded(models: readonly BergamotResidentModel[]): void {
		this.loadedModels.push(...models);
	}

	public recordFreed(event: BergamotModelFreedEvent): void {
		this.freedEvents.push(event);
	}

	public recordUsed(event: BergamotModelUsageEvent): void {
		this.usedEvents.push(event);
	}

	public reset(): void {
		this.resetCalls += 1;
	}

	public getStatus(): BergamotModelResidencyStatus {
		return {
			limitBytes: Number.POSITIVE_INFINITY,
			usedBytes: 0,
			residents: [],
		};
	}
}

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

const createScriptedEngine = (residency: ScriptedResidencyManager) => {
	const tracker = createTrackedWasmModuleLoader();
	const engine = new BergamotEngine({
		wasmModuleLoader: tracker.wasmModuleLoader,
		modelResidency: residency,
	});

	return { tracker, engine };
};

describe('BergamotEngine residency probes', () => {
	test('forwards incoming byte sizes and protected directions to the manager', async () => {
		const { enRu } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		const { engine } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }], {
			protectedDirections: [TR_EN],
		});

		const sizeBytes = getModelBuffersByteLength(enRu);

		expect(residency.admissionRequests).toEqual([
			{
				incoming: [{ direction: EN_RU, sizeBytes }],
				protectedDirections: [TR_EN],
			},
		]);
		expect(residency.loadedModels).toEqual([{ direction: EN_RU, sizeBytes }]);
	});

	test('rejects a plan that nominates a protected resident as victim', async () => {
		const { enRu, trEn } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		residency.plans.push({ victims: [] }, { victims: [EN_RU] });
		const { engine, tracker } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);

		await expect(
			engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }], {
				protectedDirections: [EN_RU],
			}),
		).rejects.toThrow(/selected protected victim/);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(true);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(false);
		expect(tracker.generations[0].models).toHaveLength(1);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(0);
		expect(tracker.generations[0].allocatedBytes).toBe(
			getModelBuffersByteLength(enRu),
		);
		expect(residency.loadedModels).toHaveLength(1);
		expect(residency.freedEvents).toEqual([]);
	});

	test('rejects a plan that nominates a non-resident victim before mutating', async () => {
		const { enRu } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		residency.plans.push({ victims: [TR_EN] });
		const { engine, tracker } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();

		await expect(
			engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]),
		).rejects.toThrow(/non-resident victim/);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(false);
		expect(tracker.generations[0].allocatedBytes).toBe(0);
		expect(tracker.generations[0].models).toHaveLength(0);
		expect(residency.loadedModels).toEqual([]);
	});

	test('rejects a plan that nominates duplicate victims before mutating', async () => {
		const { enRu, trEn } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		residency.plans.push({ victims: [] }, { victims: [EN_RU, EN_RU] });
		const { engine, tracker } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);

		await expect(
			engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]),
		).rejects.toThrow(/duplicate eviction victim/);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(true);
		expect(tracker.generations[0].models).toHaveLength(1);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(0);
		expect(residency.freedEvents).toEqual([]);
		expect(residency.loadedModels).toHaveLength(1);
	});

	test('reports evicted, replaced and released frees plus translation usage', async () => {
		const { enRu, trEn } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		residency.plans.push({ victims: [] }, { victims: [EN_RU] }, { victims: [] });
		const { engine } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);
		await engine.translate({
			models: [EN_RU],
			texts: [{ text: 'Hello world', html: false }],
		});
		await engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]);
		await engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]);
		await engine.freeTranslationModels([TR_EN]);

		expect(residency.usedEvents).toEqual([{ directions: [EN_RU] }]);
		expect(residency.freedEvents).toEqual([
			{ directions: [EN_RU], reason: 'evicted' },
			{ directions: [TR_EN], reason: 'replaced' },
			{ directions: [TR_EN], reason: 'released' },
		]);
		expect(residency.loadedModels).toHaveLength(3);

		await engine.dispose();
		expect(residency.resetCalls).toBeGreaterThanOrEqual(2);
	});

	test('manager capacity failure leaves existing residents and allocations untouched', async () => {
		const { enRu, trEn } = await getBuffers();
		const residency = new ScriptedResidencyManager();
		const { engine, tracker } = createScriptedEngine(residency);
		onTestFinished(() => engine.dispose());

		await engine.initialize();
		await engine.loadTranslationModels([{ direction: EN_RU, buffers: enRu }]);

		const allocatedBytes = tracker.generations[0].allocatedBytes;
		const capacityError = new BergamotModelCapacityError({
			limitBytes: 1,
			usedBytes: 0,
			incomingBytes: 2,
		});
		residency.capacityError = capacityError;

		await expect(
			engine.loadTranslationModels([{ direction: TR_EN, buffers: trEn }]),
		).rejects.toBe(capacityError);

		expect(await engine.hasTranslationModel(EN_RU)).toBe(true);
		expect(await engine.hasTranslationModel(TR_EN)).toBe(false);
		expect(tracker.generations[0].allocatedBytes).toBe(allocatedBytes);
		expect(tracker.generations[0].models).toHaveLength(1);
		expect(tracker.generations[0].models[0].deleteCalls).toBe(0);
		expect(residency.freedEvents).toEqual([]);
		expect(residency.loadedModels).toHaveLength(1);
	});
});
