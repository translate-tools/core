import { BaseTranslator, TranslatorOptions } from '../BaseTranslator';
import { BergamotEngine } from './src/engine/BergamotEngine';
import { BergamotEngineOptions, IBergamotEngine } from './src/engine/types';
import {
	BergamotModelManager,
	BergamotModelManagerOptions,
} from './src/model/BergamotModelManager';

export type BergamotTranslatorOptions = BergamotEngineOptions &
	Omit<BergamotModelManagerOptions, 'fetcher'> & {
		/**
		 * Optional custom engine implementation (e.g. a Web Worker adapter).
		 * Defaults to in-process `BergamotEngine`.
		 */
		engine?: IBergamotEngine;
	};

export type { BergamotEngineOptions, BergamotModelManagerOptions, IBergamotEngine };
export { BergamotEngine, BergamotModelManager };

/**
 * Local offline machine translator powered by Bergamot WASM.
 * Works in both Node.js and browser environments.
 */
export class BergamotTranslator extends BaseTranslator<BergamotTranslatorOptions> {
	public static readonly translatorName = 'BergamotTranslator';

	public static isSupportedAutoFrom() {
		return false;
	}

	public static getSupportedLanguages(): string[] {
		// Languages available in the default Bergamot model registry
		// prettier-ignore
		return [
			'bg', 'cs', 'de', 'en', 'es', 'et', 'fr',
			'it', 'nb', 'nn', 'pl', 'pt', 'ru', 'uk',
		];
	}

	private readonly engine: IBergamotEngine;
	private readonly modelManager: BergamotModelManager;
	private initPromise: Promise<void> | null = null;
	private readonly modelLoadPromises = new Map<string, Promise<void>>();

	constructor(options?: TranslatorOptions<BergamotTranslatorOptions>) {
		super(options);

		this.engine = this.options.engine ?? new BergamotEngine();
		this.modelManager = new BergamotModelManager({
			registryUrl: this.options.registryUrl,
			downloadTimeout: this.options.downloadTimeout,
			pivotLanguage: this.options.pivotLanguage,
			fetcher: this.options.fetcher,
		});
	}

	public getLengthLimit() {
		return 5000;
	}

	public getRequestsTimeout() {
		return 0;
	}

	public async translate(text: string, from: string, to: string): Promise<string> {
		const [result] = await this.translateBatch([text], from, to);
		if (result === null) {
			throw new Error(`Failed to translate text from '${from}' to '${to}'`);
		}
		return result;
	}

	public async translateBatch(
		texts: string[],
		from: string,
		to: string,
	): Promise<(string | null)[]> {
		if (texts.length === 0) {
			return [];
		}

		await this.ensureInitialized();

		const models = await this.modelManager.getModels({ from, to });

		await Promise.all(
			models.map((model) =>
				this.ensureModelLoaded({ from: model.from, to: model.to }),
			),
		);

		const responses = await this.engine.translate({
			models: models.map(({ from: modelFrom, to: modelTo }) => ({
				from: modelFrom,
				to: modelTo,
			})),
			texts: texts.map((text) => ({
				text,
				html: false,
			})),
		});

		return responses.map((response) => response.target.text);
	}

	public async dispose(): Promise<void> {
		this.initPromise = null;
		this.modelLoadPromises.clear();
		await this.engine.dispose();
	}

	private ensureInitialized(): Promise<void> {
		if (!this.initPromise) {
			const promise = this.engine.initialize({
				cacheSize: this.options.cacheSize,
				useNativeIntGemm: this.options.useNativeIntGemm,
				wasmBinary: this.options.wasmBinary,
				wasmUrl: this.options.wasmUrl,
			});
			this.initPromise = promise;
			promise.catch(() => {
				this.initPromise = null;
			});
		}
		return this.initPromise;
	}

	private async ensureModelLoaded(direction: {
		from: string;
		to: string;
	}): Promise<void> {
		if (await this.engine.hasTranslationModel(direction)) {
			return;
		}

		const key = JSON.stringify(direction);
		let loadPromise = this.modelLoadPromises.get(key);
		if (!loadPromise) {
			loadPromise = (async () => {
				try {
					const buffers =
						await this.modelManager.getTranslationModel(direction);
					await this.engine.loadTranslationModel(direction, buffers);
				} finally {
					this.modelLoadPromises.delete(key);
				}
			})();
			this.modelLoadPromises.set(key, loadPromise);
		}

		await loadPromise;
	}
}
