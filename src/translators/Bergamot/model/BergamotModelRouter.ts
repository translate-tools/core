import { TranslationDirection } from '../types';
import { IBergamotModelRouter } from './types';

export type BergamotModelRouterOptions = {
	/**
	 * Intermediate language used to pivot when no direct model exists.
	 * Defaults to `'en'`. Pass `null` to disable pivoting and allow only
	 * direct models.
	 */
	pivotLanguage?: string | null;
};

/**
 * Stateless router that resolves direct or single-hop pivoted translation routes
 * from a list of available direct Bergamot models.
 */
export class BergamotModelRouter implements IBergamotModelRouter {
	private readonly pivotLanguage: string | null;

	constructor(options: BergamotModelRouterOptions = {}) {
		// `null` is meaningful (pivoting disabled) — only `undefined` falls back.
		this.pivotLanguage =
			options.pivotLanguage === undefined ? 'en' : options.pivotLanguage;
	}

	public findRoute(
		availableModels: readonly TranslationDirection[],
		{ from, to }: TranslationDirection,
	): TranslationDirection[] | null {
		const direct = availableModels.find(
			(model) => model.from === from && model.to === to,
		);
		if (direct) {
			return [{ from: direct.from, to: direct.to }];
		}

		if (this.pivotLanguage === null) {
			return null;
		}

		const outbound = availableModels.find(
			(model) => model.from === from && model.to === this.pivotLanguage,
		);
		const inbound = availableModels.find(
			(model) => model.from === this.pivotLanguage && model.to === to,
		);

		if (outbound && inbound) {
			return [
				{ from: outbound.from, to: outbound.to },
				{ from: inbound.from, to: inbound.to },
			];
		}

		return null;
	}
}
