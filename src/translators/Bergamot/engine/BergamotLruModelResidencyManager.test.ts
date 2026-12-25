import { TranslationDirection } from '../types';

import { BergamotModelCapacityError } from './BergamotModelCapacityError';
import { BergamotLruModelResidencyManager } from './BergamotLruModelResidencyManager';

const direction = (from: string, to: string): TranslationDirection => ({ from, to });

const model = (from: string, to: string, sizeBytes: number) => ({
	direction: direction(from, to),
	sizeBytes,
});

describe('BergamotLruModelResidencyManager', () => {
	test('works without a limit: never evicts and reports infinite budget', () => {
		const manager = new BergamotLruModelResidencyManager();
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);

		expect(manager.getStatus()).toEqual({
			limitBytes: Number.POSITIVE_INFINITY,
			usedBytes: 0,
			residents: [],
		});

		manager.recordLoaded([enRu]);

		expect(manager.planAdmission({ incoming: [ruEn] })).toEqual({ victims: [] });

		manager.recordLoaded([ruEn]);

		const status = manager.getStatus();
		expect(status.usedBytes).toBe(200);
		expect(status.residents).toEqual([enRu, ruEn]);
	});

	test('defaults to no limit for NaN, negative and infinite limits', () => {
		for (const limitBytes of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
			const manager = new BergamotLruModelResidencyManager({ limitBytes });
			const big = model('en', 'ru', 1_000_000);

			expect(manager.getStatus().limitBytes).toBe(Number.POSITIVE_INFINITY);
			expect(manager.planAdmission({ incoming: [big] })).toEqual({
				victims: [],
			});
		}
	});

	test('admits models up to the exact byte limit without evicting', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 200 });
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);

		manager.recordLoaded([enRu]);

		expect(manager.planAdmission({ incoming: [ruEn] })).toEqual({ victims: [] });

		manager.recordLoaded([ruEn]);
		expect(manager.getStatus().usedBytes).toBe(200);
	});

	test('evicts the least recently used model first', () => {
		let now = 1;
		const manager = new BergamotLruModelResidencyManager({
			limitBytes: 300,
			now: () => now,
		});
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);
		const enFr = model('en', 'fr', 100);

		manager.recordLoaded([enRu]);
		now = 2;
		manager.recordLoaded([ruEn]);
		now = 3;
		manager.recordLoaded([enFr]);
		now = 4;
		manager.recordUsed({ directions: [enRu.direction] });

		const plan = manager.planAdmission({
			incoming: [model('fr', 'en', 100)],
		});

		expect(plan.victims).toEqual([ruEn.direction]);
	});

	test('evicts as many models as the budget requires, oldest first', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 300 });
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);
		const enFr = model('en', 'fr', 80);

		manager.recordLoaded([enRu, ruEn, enFr]);

		const plan = manager.planAdmission({
			incoming: [model('fr', 'en', 220)],
		});

		expect(plan.victims).toEqual([enRu.direction, ruEn.direction]);
	});

	test('never evicts protected or incoming directions', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 200 });
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);
		const enFr = model('en', 'fr', 100);

		manager.recordLoaded([enRu, ruEn]);

		expect(
			manager.planAdmission({
				incoming: [enFr],
				protectedDirections: [enRu.direction],
			}),
		).toEqual({ victims: [ruEn.direction] });

		expect(() =>
			manager.planAdmission({
				incoming: [enFr],
				protectedDirections: [enRu.direction, ruEn.direction],
			}),
		).toThrow(BergamotModelCapacityError);

		expect(manager.getStatus().usedBytes).toBe(200);
	});

	test('accounts for a replaced resident before allocating the incoming copy', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 200 });
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);

		manager.recordLoaded([enRu, ruEn]);

		expect(manager.planAdmission({ incoming: [model('en', 'ru', 100)] })).toEqual({
			victims: [],
		});

		expect(manager.planAdmission({ incoming: [model('en', 'ru', 150)] })).toEqual({
			victims: [ruEn.direction],
		});
	});

	test('rejects admission when incoming alone exceeds the limit without mutating state', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 100 });
		const enRu = model('en', 'ru', 100);
		manager.recordLoaded([enRu]);

		const before = manager.getStatus();
		let caught: unknown;

		try {
			manager.planAdmission({ incoming: [model('ru', 'en', 150)] });
		} catch (error) {
			caught = error;
		}

		expect(caught).toBeInstanceOf(BergamotModelCapacityError);
		expect(caught).toMatchObject({
			code: 'BERGAMOT_MODEL_CAPACITY_EXCEEDED',
			limitBytes: 100,
			usedBytes: 100,
			incomingBytes: 150,
		});
		expect(manager.getStatus()).toEqual(before);
	});

	test('tracks freed models, ignores unknown frees and resets state', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 300 });
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);

		manager.recordLoaded([enRu, ruEn]);
		manager.recordFreed({
			directions: [direction('zz', 'qq')],
			reason: 'released',
		});
		manager.recordFreed({ directions: [enRu.direction], reason: 'released' });

		expect(manager.getStatus()).toEqual({
			limitBytes: 300,
			usedBytes: 100,
			residents: [ruEn],
		});

		manager.reset();
		expect(manager.getStatus()).toEqual({
			limitBytes: 300,
			usedBytes: 0,
			residents: [],
		});
	});

	test('replaces an existing resident when the same direction is recorded again', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 300 });
		const enRu = model('en', 'ru', 100);

		manager.recordLoaded([enRu]);
		manager.recordLoaded([model('en', 'ru', 250)]);

		expect(manager.getStatus()).toEqual({
			limitBytes: 300,
			usedBytes: 250,
			residents: [model('en', 'ru', 250)],
		});
	});
});
