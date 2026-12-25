import { BaseTranslator } from '../BaseTranslator';
import { BergamotEngine } from './engine/BergamotEngine';
import { BergamotEngineOptions, IBergamotEngine } from './engine/types';
import { BergamotCachedModelProvider } from './model/BergamotCachedModelProvider';
import { BergamotModelRouter } from './model/BergamotModelRouter';
import { BergamotRegistryModelProvider } from './model/registry/BergamotRegistryModelProvider';
import { BergamotMemoryModelStorage } from './model/storage/BergamotMemoryModelStorage';
import {
	IBergamotModelProvider,
	IBergamotModelRouter,
	IBergamotModelStorage,
} from './model/types';
import { TranslationDirection } from './types';

const MAX_MODEL_LOAD_ATTEMPTS = 2;

export type BergamotTranslatorOptions = {
	/**
	 * Provider supplying available direct models and their binary buffers.
	 * Defaults to a memory-cached standard registry provider.
	 */
	modelProvider?: IBergamotModelProvider;

	/**
	 * Storage used by the default model provider, e.g. for offline caching.
	 * Defaults to in-memory storage. Ignored when `modelProvider` is supplied.
	 */
	modelStorage?: IBergamotModelStorage;

	/**
	 * Stateless router resolving direct or pivoted model routes. Defaults to
	 * `BergamotModelRouter` pivoting through 'en'.
	 */
	router?: IBergamotModelRouter;

	/**
	 * Optional configuration forwarded to `engine.initialize(...)`.
	 */
	engineOptions?: BergamotEngineOptions;

	/**
	 * Structural HTML translation mode.
	 *
	 * In this mode expected an HTML input. Exception will be thrown for a text that is not wrapped in HTML tags.
	 *
	 * Attribute values will not be translated
	 *
	 *
	 * @example
	 * `<p>Hello <b source="world">world</b></p>`
	 * // will be translated as
	 * `<p>Привет, <b source="world">мир</b></p>`
	 *
	 *
	 * @example
	 * // will throw an exception:
	 * `Hello <b source="world">world</b>`
	 */
	html?: boolean;
};

/**
 * Composable local machine translator powered by Bergamot WASM.
 *
 * The engine is optional and defaults to the isomorphic in-process
 * `BergamotEngine`. Use the environment presets (`BergamotNodeTranslator`
 * in `Bergamot/node`, `BergamotBrowserTranslator` in `Bergamot/browser`)
 * for worker execution and platform persistence/offline cache defaults.
 */
export class BergamotTranslator extends BaseTranslator<BergamotTranslatorOptions> {
	public static readonly translatorName = 'BergamotTranslator';

	public static isSupportedAutoFrom() {
		return false;
	}

	public static getSupportedLanguages() {
		// eslint-disable
		// prettier-ignore
		return [
			'af', 'ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'cs', 'da',
			'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'gl',
			'gu', 'hbs', 'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja',
			'kn', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nb', 'nl', 'nn',
			'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sq', 'sr', 'sv',
			'ta', 'te', 'th', 'tl', 'tr', 'ug', 'uk', 'ur', 'vi', 'zh',
			'zh_hant'
		]
		// eslint-enable
	}

	private readonly engine: IBergamotEngine;
	private readonly modelProvider: IBergamotModelProvider;
	private readonly router: IBergamotModelRouter;
	private readonly engineOptions?: BergamotEngineOptions;

	private initPromise: Promise<void> | null = null;
	private readonly modelLoadPromises = new Map<string, Promise<void>>();

	constructor(
		engine: IBergamotEngine = new BergamotEngine(),
		protected readonly options: BergamotTranslatorOptions = {},
	) {
		super(options);

		this.engine = engine;
		this.modelProvider =
			options.modelProvider ??
			new BergamotCachedModelProvider(
				new BergamotRegistryModelProvider(),
				options.modelStorage ?? new BergamotMemoryModelStorage(),
			);
		this.router = options.router ?? new BergamotModelRouter();
		this.engineOptions = options.engineOptions;
	}

	public getLengthLimit() {
		// Local WASM segmentation handles long input; there is no remote API cap.
		return 50_000;
	}

	public getRequestsTimeout() {
		return 0;
	}

	/**
	 * Checks whether a direct or pivoted translation route exists for `from -> to`
	 * using the models currently exposed by `modelProvider`.
	 * Works offline when backed by `BergamotStorageModelProvider` or
	 * `BergamotCachedModelProvider`.
	 */
	public async canTranslate(from: string, to: string): Promise<boolean> {
		const availableModels = await this.modelProvider.getAvailableModels();
		return this.router.findRoute(availableModels, { from, to }) !== null;
	}

	/**
	 * Returns all languages present in the currently available model directions.
	 * Availability is provider-driven (registry and/or local storage), so there is
	 * no fixed static language list.
	 */
	public async getAvailableLanguages(): Promise<string[]> {
		const models = await this.modelProvider.getAvailableModels();
		const languages = new Set<string>();

		for (const { from, to } of models) {
			languages.add(from);
			languages.add(to);
		}

		return [...languages].sort();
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

		const availableModels = await this.modelProvider.getAvailableModels();
		const route = this.router.findRoute(availableModels, { from, to });
		if (route === null) {
			throw new Error(
				`No model route available to translate from '${from}' to '${to}'`,
			);
		}

		await this.ensureInitialized();

		for (let attempt = 1; attempt <= MAX_MODEL_LOAD_ATTEMPTS; attempt += 1) {
			await Promise.all(
				route.map((direction) => this.ensureModelLoaded(direction, route)),
			);

			try {
				const responses = await this.engine.translate({
					models: route,
					texts: texts.map((text) => ({
						text,
						html: this.options.html ?? false,
					})),
				});

				return responses.map((response) => response.target.text);
			} catch (error) {
				if (attempt >= MAX_MODEL_LOAD_ATTEMPTS) {
					throw error;
				}

				const loaded = await Promise.all(
					route.map((direction) => this.engine.hasTranslationModel(direction)),
				);

				// Only a model evicted between load and translate is retried; any
				// other failure belongs to the caller.
				if (loaded.every(Boolean)) {
					throw error;
				}
			}
		}

		throw new Error('Model load retry loop exited unexpectedly');
	}

	public async dispose(): Promise<void> {
		this.initPromise = null;
		this.modelLoadPromises.clear();
		await this.engine.dispose();
	}

	private ensureInitialized(): Promise<void> {
		if (!this.initPromise) {
			const promise = this.engine.initialize(this.engineOptions);
			this.initPromise = promise;
			promise.catch(() => {
				this.initPromise = null;
			});
		}
		return this.initPromise;
	}

	private async ensureModelLoaded(
		direction: TranslationDirection,
		protectedDirections: readonly TranslationDirection[],
	): Promise<void> {
		if (await this.engine.hasTranslationModel(direction)) {
			return;
		}

		const key = JSON.stringify(direction);
		let loadPromise = this.modelLoadPromises.get(key);
		if (!loadPromise) {
			loadPromise = (async () => {
				try {
					const buffers = await this.modelProvider.getModel(direction);
					await this.engine.loadTranslationModels([{ direction, buffers }], {
						protectedDirections,
					});
				} finally {
					this.modelLoadPromises.delete(key);
				}
			})();
			this.modelLoadPromises.set(key, loadPromise);
		}

		await loadPromise;
	}
}
