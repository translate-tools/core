import { TranslationDirection } from '../types';

import { BergamotModelCapacityError } from './BergamotModelCapacityError';
import { BergamotLruModelResidencyManager } from './BergamotLruModelResidencyManager';

const direction = (from: string, to: string): TranslationDirection => ({ from, to });

const model = (from: string, to: string, sizeBytes: number) => ({
	direction: direction(from, to),
	sizeBytes,
});

describe('BergamotLruModelResidencyManager probes', () => {
	test('planAdmission is pure: repeated calls return identical plans', () => {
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

		const before = manager.getStatus();
		const request = {
			incoming: [model('fr', 'en', 100)],
			protectedDirections: [direction('en', 'ru')],
		};

		const first = manager.planAdmission(request);

		expect(first.victims.length).toBeGreaterThan(0);

		for (let i = 0; i < 5; i += 1) {
			expect(manager.planAdmission(request)).toEqual(first);
		}

		expect(manager.getStatus()).toEqual(before);
	});

	test('capacity failure leaves residents untouched across repeated attempts', () => {
		let now = 1;
		const manager = new BergamotLruModelResidencyManager({
			limitBytes: 200,
			now: () => now,
		});
		const enRu = model('en', 'ru', 100);
		const ruEn = model('ru', 'en', 100);
		manager.recordLoaded([enRu]);
		now = 2;
		manager.recordLoaded([ruEn]);

		const before = manager.getStatus();
		const request = {
			incoming: [model('en', 'fr', 100)],
			protectedDirections: [enRu.direction, ruEn.direction],
		};

		for (let i = 0; i < 5; i += 1) {
			try {
				manager.planAdmission(request);
			} catch (error) {
				expect(error).toBeInstanceOf(BergamotModelCapacityError);
			}
		}

		expect(manager.getStatus()).toEqual(before);
	});

	test('simulated admissions keep usedBytes within the limit and equal to residents', () => {
		let now = 0;
		const limitBytes = 250;
		const manager = new BergamotLruModelResidencyManager({
			limitBytes,
			now: () => {
				now += 1;
				return now;
			},
		});

		const operations = [
			{ from: 'l1', to: 't1', sizeBytes: 120 },
			{ from: 'l2', to: 't2', sizeBytes: 130 },
			{ from: 'l3', to: 't3', sizeBytes: 80 },
			{ from: 'l4', to: 't4', sizeBytes: 70 },
			{ from: 'l5', to: 't5', sizeBytes: 200 },
			{ from: 'l6', to: 't6', sizeBytes: 60 },
		];

		for (const operation of operations) {
			const incoming = model(operation.from, operation.to, operation.sizeBytes);
			const plan = manager.planAdmission({ incoming: [incoming] });

			if (plan.victims.length > 0) {
				manager.recordFreed({
					directions: plan.victims,
					reason: 'evicted',
				});
			}

			manager.recordLoaded([incoming]);

			const status = manager.getStatus();
			const residentTotal = status.residents.reduce(
				(total, resident) => total + resident.sizeBytes,
				0,
			);

			expect(status.usedBytes).toBe(residentTotal);
			expect(status.usedBytes).toBeLessThanOrEqual(limitBytes);

			const firstResident = status.residents[0];
			if (firstResident) {
				manager.recordUsed({ directions: [firstResident.direction] });
			}
		}
	});

	test('tolerates duplicate and unknown event directions without corrupting accounting', () => {
		const manager = new BergamotLruModelResidencyManager({ limitBytes: 200 });
		const enRu = model('en', 'ru', 100);

		manager.recordLoaded([enRu, enRu]);
		expect(manager.getStatus().usedBytes).toBe(100);

		manager.recordUsed({
			directions: [direction('zz', 'qq'), enRu.direction, enRu.direction],
		});
		manager.recordFreed({
			directions: [direction('zz', 'qq'), enRu.direction, enRu.direction],
			reason: 'released',
		});

		expect(manager.getStatus()).toEqual({
			limitBytes: 200,
			usedBytes: 0,
			residents: [],
		});

		expect(
			manager.planAdmission({
				incoming: [
					model('en', 'ru', 100),
					model('en', 'ru', 100),
					model('ru', 'en', 100),
				],
			}),
		).toEqual({ victims: [] });
	});
});
