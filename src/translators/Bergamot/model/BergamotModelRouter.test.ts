import { TranslationDirection } from '../types';

import { BergamotModelRouter } from './BergamotModelRouter';

// Shared fixture mirrors the documented contract: at most one pivot hop, ever.
const euModels: TranslationDirection[] = [
	{ from: 'en', to: 'ru' },
	{ from: 'fr', to: 'en' },
];

describe('BergamotModelRouter', () => {
	const pivotRouter = new BergamotModelRouter({ pivotLanguage: 'en' });

	test('Returns the single direct leg when the pair is available', () => {
		expect(pivotRouter.findRoute(euModels, { from: 'en', to: 'ru' })).toEqual([
			{ from: 'en', to: 'ru' },
		]);
	});

	test('Prefers a direct model over an otherwise valid pivot route', () => {
		const models: TranslationDirection[] = [
			{ from: 'fr', to: 'ru' },
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'ru' },
		];

		expect(pivotRouter.findRoute(models, { from: 'fr', to: 'ru' })).toEqual([
			{ from: 'fr', to: 'ru' },
		]);
	});

	test('Returns the two-leg pivot route through the configured language', () => {
		expect(pivotRouter.findRoute(euModels, { from: 'fr', to: 'ru' })).toEqual([
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'ru' },
		]);
	});

	test('Never chains through multiple intermediate languages', () => {
		// de->fr->en->it exists as edges, but hops beyond one pivot are out of
		// contract: the router must answer null, not a partial route.
		const models: TranslationDirection[] = [
			{ from: 'de', to: 'fr' },
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'it' },
		];

		expect(pivotRouter.findRoute(models, { from: 'de', to: 'it' })).toBeNull();
	});

	test('Disables pivoting entirely when pivotLanguage is null', () => {
		const router = new BergamotModelRouter({ pivotLanguage: null });

		expect(router.findRoute(euModels, { from: 'fr', to: 'ru' })).toBeNull();
	});

	test('Returns null when only the first pivot leg exists', () => {
		expect(
			pivotRouter.findRoute([{ from: 'fr', to: 'en' }], { from: 'fr', to: 'ru' }),
		).toBeNull();
	});

	test('Returns null when only the second pivot leg exists', () => {
		expect(
			pivotRouter.findRoute([{ from: 'en', to: 'ru' }], { from: 'fr', to: 'ru' }),
		).toBeNull();
	});

	test('Treats directions strictly: a reverse query never matches', () => {
		expect(pivotRouter.findRoute(euModels, { from: 'ru', to: 'en' })).toBeNull();
	});

	test('Returns null for an identical from/to pair without a self model', () => {
		expect(pivotRouter.findRoute(euModels, { from: 'en', to: 'en' })).toBeNull();
	});

	test('Returns null for an empty model list', () => {
		expect(pivotRouter.findRoute([], { from: 'en', to: 'ru' })).toBeNull();
	});

	test('Never mutates the input list or its entries', () => {
		const models: TranslationDirection[] = [
			Object.freeze({ from: 'fr', to: 'en' }),
			Object.freeze({ from: 'en', to: 'ru' }),
		];

		Object.freeze(models);

		// Any internal mutation attempt would throw TypeError under strict mode.
		expect(pivotRouter.findRoute(models, { from: 'fr', to: 'ru' })).toEqual([
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'ru' },
		]);
	});

	test('Returns fresh route objects that cannot poison later queries', () => {
		const first = pivotRouter.findRoute(euModels, { from: 'fr', to: 'ru' })!;

		first[0].to = 'corrupted';

		expect(pivotRouter.findRoute(euModels, { from: 'fr', to: 'ru' })).toEqual([
			{ from: 'fr', to: 'en' },
			{ from: 'en', to: 'ru' },
		]);
	});
});
