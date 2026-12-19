import { BaseTranslator, TranslatorOptions } from '../BaseTranslator';
import { BergamotEngine } from './src/engine/BergamotEngine';
import { BergamotEngineOptions, IBergamotEngine } from './src/engine/types';
import {
	WorkerBergamotEngine,
	WorkerBergamotEngineOptions,
} from './src/engine/worker/WorkerBergamotEngine';
import {
	BergamotModelRouter,
	BergamotModelRouterOptions,
} from './src/model/BergamotModelRouter';
import { CachedBergamotModelProvider } from './src/model/CachedBergamotModelProvider';
import {
	DEFAULT_BERGAMOT_REGISTRY_URL,
	RegistryBergamotModelProvider,
	RegistryBergamotModelProviderOptions,
} from './src/model/RegistryBergamotModelProvider';
import { FileSystemModelStorage } from './src/model/storage/FileSystemModelStorage';
import { MemoryModelStorage } from './src/model/storage/MemoryModelStorage';
import { StorageBergamotModelProvider } from './src/model/StorageBergamotModelProvider';
import {
	IBergamotModelProvider,
	IBergamotModelRouter,
	IBergamotModelStorage,
} from './src/model/types';
import { LanguagesDirection, ModelBuffers, ModelConfig } from './src/types';

export type BergamotTranslatorOptions = {
	/**
	 * WASM execution engine (e.g. in-process `BergamotEngine` or `WorkerBergamotEngine`).
	 */
	engine: IBergamotEngine;

	/**
	 * Provider supplying available direct models and their binary buffers
	 * (e.g. `RegistryBergamotModelProvider`, `CachedBergamotModelProvider`,
	 * or `StorageBergamotModelProvider`).
	 */
	modelProvider: IBergamotModelProvider;

	/**
	 * Stateless router that resolves direct or pivoted model routes from
	 * the available direct models.
	 */
	router: IBergamotModelRouter;

	/**
	 * Optional configuration forwarded to `engine.initialize(...)`.
	 */
	engineOptions?: BergamotEngineOptions;
};

export type {
	BergamotEngineOptions,
	BergamotModelRouterOptions,
	IBergamotEngine,
	IBergamotModelProvider,
	IBergamotModelRouter,
	IBergamotModelStorage,
	LanguagesDirection,
	ModelBuffers,
	ModelConfig,
	RegistryBergamotModelProviderOptions,
	WorkerBergamotEngineOptions,
};

export {
	BergamotEngine,
	BergamotModelRouter,
	CachedBergamotModelProvider,
	DEFAULT_BERGAMOT_REGISTRY_URL,
	FileSystemModelStorage,
	MemoryModelStorage,
	RegistryBergamotModelProvider,
	StorageBergamotModelProvider,
	WorkerBergamotEngine,
};

/**
 * Composable local machine translator powered by Bergamot WASM.
 *
 * All core dependencies (`engine`, `modelProvider`, `router`) are injected
 * explicitly so callers can freely compose caching, offline storage, custom
 * registries, or Web Worker execution adapters.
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
	private readonly modelProvider: IBergamotModelProvider;
	private readonly router: IBergamotModelRouter;
	private readonly engineOptions?: BergamotEngineOptions;

	private initPromise: Promise<void> | null = null;
	private readonly modelLoadPromises = new Map<string, Promise<void>>();

	constructor(options: TranslatorOptions<BergamotTranslatorOptions>) {
		super(options);

		this.engine = options.engine;
		this.modelProvider = options.modelProvider;
		this.router = options.router;
		this.engineOptions = options.engineOptions;
	}

	public getLengthLimit() {
		return 5000;
	}

	public getRequestsTimeout() {
		return 0;
	}

	/**
	 * Checks whether a direct or pivoted translation route exists for `from -> to`
	 * using the models currently exposed by `modelProvider`.
	 * Works offline when backed by `StorageBergamotModelProvider` or
	 * `CachedBergamotModelProvider`.
	 */
	public async canTranslate(from: string, to: string): Promise<boolean> {
		const availableModels = await this.modelProvider.getAvailableModels();
		return this.router.findRoute(availableModels, { from, to }) !== null;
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

		await Promise.all(route.map((direction) => this.ensureModelLoaded(direction)));

		const responses = await this.engine.translate({
			models: route,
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
			const promise = this.engine.initialize(this.engineOptions);
			this.initPromise = promise;
			promise.catch(() => {
				this.initPromise = null;
			});
		}
		return this.initPromise;
	}

	private async ensureModelLoaded(direction: LanguagesDirection): Promise<void> {
		if (await this.engine.hasTranslationModel(direction)) {
			return;
		}

		const key = JSON.stringify(direction);
		let loadPromise = this.modelLoadPromises.get(key);
		if (!loadPromise) {
			loadPromise = (async () => {
				try {
					const buffers = await this.modelProvider.getModel(direction);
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
