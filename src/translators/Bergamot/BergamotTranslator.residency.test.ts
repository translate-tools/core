import { downloadModelsInCache } from './__tests__/cache';
import { createCachedTestModelProvider } from './__tests__/modelSources';
import { BergamotTranslator } from './BergamotTranslator';
import { BergamotEngine } from './engine/BergamotEngine';
import { BergamotLruModelResidencyManager } from './engine/BergamotLruModelResidencyManager';
import {
	BergamotModelAdmissionPlan,
	BergamotModelAdmissionRequest,
	BergamotModelFreedEvent,
	BergamotModelResidencyStatus,
	BergamotModelUsageEvent,
	BergamotResidentModel,
	IBergamotModelResidencyManager,
} from './engine/types';
import { ModelBuffers, TranslationDirection } from './types';

vi.setConfig({
	// Real engine boot plus real model loads for retry scenarios.
	testTimeout: 60_000,
});

const EN_RU: TranslationDirection = { from: 'en', to: 'ru' };
const TR_EN: TranslationDirection = { from: 'tr', to: 'en' };

beforeAll(
	() =>
		downloadModelsInCache([
			{ from: 'en', to: 'ru' },
			{ from: 'tr', to: 'en' },
		]),
	180_000,
);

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

const sameDirection = (
	left: TranslationDirection,
	right: TranslationDirection,
): boolean => left.from === right.from && left.to === right.to;

/**
 * Residency policy double: consumes scripted victim plans and can run a real
 * competing admission from `onLoaded`, so eviction happens through the
 * engine's own admission path instead of a wrapped or fake engine.
 */
class ScriptedResidencyManager implements IBergamotModelResidencyManager {
	public readonly admissionRequests: BergamotModelAdmissionRequest[] = [];
	public readonly plans: BergamotModelAdmissionPlan[] = [];
	public onLoaded: ((models: readonly BergamotResidentModel[]) => void) | null = null;

	public planAdmission(
		request: BergamotModelAdmissionRequest,
	): BergamotModelAdmissionPlan {
		this.admissionRequests.push(request);

		return this.plans.shift() ?? { victims: [] };
	}

	public recordLoaded(models: readonly BergamotResidentModel[]): void {
		this.onLoaded?.(models);
	}

	public recordFreed(_event: BergamotModelFreedEvent): void {}

	public recordUsed(_event: BergamotModelUsageEvent): void {}

	public reset(): void {}

	public getStatus(): BergamotModelResidencyStatus {
		return {
			limitBytes: Number.POSITIVE_INFINITY,
			usedBytes: 0,
			residents: [],
		};
	}
}

const createEvictionSetup = (trEn: ModelBuffers, evictions: number) => {
	const { modelProvider } = createCachedTestModelProvider();
	const residency = new ScriptedResidencyManager();
	const engine = new BergamotEngine({ modelResidency: residency });
	const pendingLoads: Promise<void>[] = [];
	const loadErrors: unknown[] = [];
	let remainingEvictions = evictions;

	residency.onLoaded = (models) => {
		if (remainingEvictions <= 0) {
			return;
		}
		if (!models.some(({ direction }) => sameDirection(direction, EN_RU))) {
			return;
		}

		remainingEvictions -= 1;

		queueMicrotask(() => {
			const load = engine.loadTranslationModels([
				{ direction: TR_EN, buffers: trEn },
			]);

			pendingLoads.push(load);
			void load.catch((error: unknown) => {
				loadErrors.push(error);
			});
		});
	};

	return {
		translator: new BergamotTranslator(engine, { modelProvider }),
		residency,
		pendingLoads,
		loadErrors,
	};
};

const createRecordingManager = () => {
	const delegate = new BergamotLruModelResidencyManager();
	const admissionRequests: BergamotModelAdmissionRequest[] = [];
	const manager: IBergamotModelResidencyManager = {
		planAdmission(request) {
			admissionRequests.push(request);
			return delegate.planAdmission(request);
		},
		recordLoaded(models) {
			delegate.recordLoaded(models);
		},
		recordFreed(event) {
			delegate.recordFreed(event);
		},
		recordUsed(event) {
			delegate.recordUsed(event);
		},
		reset() {
			delegate.reset();
		},
		getStatus() {
			return delegate.getStatus();
		},
	};

	return { manager, admissionRequests };
};

describe('BergamotTranslator residency handling', () => {
	test('retries when the residency policy evicts the model between load and translate', async () => {
		const { trEn } = await getBuffers();
		const { translator, residency, pendingLoads, loadErrors } = createEvictionSetup(
			trEn,
			1,
		);
		residency.plans.push({ victims: [] }, { victims: [EN_RU] }, { victims: [TR_EN] });
		onTestFinished(() => translator.dispose());

		const translation = await translator.translate('Hello world', 'en', 'ru');

		await Promise.all(pendingLoads);

		expect(loadErrors).toEqual([]);
		expect(residency.admissionRequests).toHaveLength(3);
		expect(translation.toLowerCase()).toMatch(/привет|здравствуй|мир/);
	});

	test('gives up after the bounded retry count when eviction keeps happening', async () => {
		const { trEn } = await getBuffers();
		const { translator, residency, pendingLoads, loadErrors } = createEvictionSetup(
			trEn,
			2,
		);
		residency.plans.push(
			{ victims: [] },
			{ victims: [EN_RU] },
			{ victims: [TR_EN] },
			{ victims: [EN_RU] },
		);
		onTestFinished(() => translator.dispose());

		await expect(
			translator.translate('Hello world', 'en', 'ru'),
		).rejects.toMatchObject({ code: 'BERGAMOT_MODEL_NOT_LOADED' });

		await Promise.all(pendingLoads);

		expect(loadErrors).toEqual([]);
		expect(residency.admissionRequests).toHaveLength(4);
	});

	test('passes the route as protectedDirections when loading models', async () => {
		const { modelProvider } = createCachedTestModelProvider();
		const { manager, admissionRequests } = createRecordingManager();
		const engine = new BergamotEngine({ modelResidency: manager });
		const translator = new BergamotTranslator(engine, { modelProvider });
		onTestFinished(() => translator.dispose());

		await translator.translate('Hello world', 'en', 'ru');

		expect(admissionRequests).toHaveLength(1);
		expect(admissionRequests[0].incoming).toEqual([
			{ direction: EN_RU, sizeBytes: expect.any(Number) },
		]);
		expect(admissionRequests[0].protectedDirections).toEqual([EN_RU]);
	});
});
