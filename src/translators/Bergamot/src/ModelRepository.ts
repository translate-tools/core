import { ModelCache } from './runtime/ModelCache';
import { ModelPlatform } from './runtime/ModelPlatform';
import {
	LanguagesDirection,
	ModelBuffers,
	ModelConfig,
	TranslationModel,
	TranslationModelFileReference,
} from './types';

type Registry = TranslationModel[];

export type ModelRepositoryOptions = {
	registryUrl?: string;
	pivotLanguage?: string;
	downloadTimeout?: number;
};

const DEFAULT_REGISTRY_URL = 'https://bergamot.s3.amazonaws.com/models/index.json';

export class ModelRepository {
	private registryPromise?: Promise<Registry>;
	private readonly modelBufferPromises = new Map<string, Promise<ModelBuffers>>();
	private readonly modelLists = new Map<string, Promise<TranslationModel[]>>();
	private readonly downloadTimeout: number;
	private readonly pivotLanguage: string;

	constructor(
		private readonly platform: ModelPlatform,
		private readonly cache: ModelCache,
		options: ModelRepositoryOptions = {},
	) {
		this.downloadTimeout = options.downloadTimeout ?? 60_000;
		this.pivotLanguage = options.pivotLanguage ?? 'en';
		this.registryUrl = options.registryUrl ?? DEFAULT_REGISTRY_URL;
	}

	private readonly registryUrl: string;

	public getModels({ from, to }: LanguagesDirection) {
		const key = JSON.stringify({ from, to });
		let promise = this.modelLists.get(key);
		if (!promise) {
			promise = this.findModels(from, to);
			this.modelLists.set(key, promise);
			promise.catch(() => this.modelLists.delete(key));
		}
		return promise;
	}

	public getTranslationModel({ from, to }: LanguagesDirection) {
		const key = JSON.stringify({ from, to });
		let promise = this.modelBufferPromises.get(key);
		if (!promise) {
			promise = this.loadTranslationModel({ from, to });
			this.modelBufferPromises.set(key, promise);
			promise.catch(() => this.modelBufferPromises.delete(key));
		}
		return promise;
	}

	private async loadRegistry(url: string): Promise<Registry> {
		const value = await this.platform.fetchRegistry(url);
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			throw new Error('Bergamot model registry must be an object');
		}
		return Object.entries(value).map(([key, entry]) => {
			if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
				throw new Error(`Invalid model entry '${key}' in Bergamot model registry`);
			}
			const { config, ...files } = entry as Record<string, unknown>;
			return {
				from: key.substring(0, 2),
				to: key.substring(2, 4),
				files: Object.fromEntries(
					Object.entries(files).filter(([name]) => name !== 'config'),
				) as Record<string, TranslationModelFileReference>,
				config: config as ModelConfig | undefined,
			};
		});
	}

	private async findModels(from: string, to: string) {
		if (!this.registryPromise) {
			this.registryPromise = this.loadRegistry(this.registryUrl).catch((error: unknown) => {
				this.registryPromise = undefined;
				throw error;
			});
		}
		const registry = await this.registryPromise;
		const direct = registry.find((model) => model.from === from && model.to === to);
		if (direct) return [direct];

		const outbound = registry.find(
			(model) => model.from === from && model.to === this.pivotLanguage,
		);
		const inbound = registry.find(
			(model) => model.from === this.pivotLanguage && model.to === to,
		);
		if (outbound && inbound) return [outbound, inbound];

		throw new Error(`No model available to translate from '${from}' to '${to}'`);
	}

	private async loadFile(file: TranslationModelFileReference) {
		const key = `${file.name}#${file.expectedSha256Hash}`;
		return this.cache.getOrLoad(key, async () => {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), this.downloadTimeout);
			try {
				return await this.platform.fetchModelFile(
					file.name,
					file.expectedSha256Hash,
					controller.signal,
				);
			} finally {
				clearTimeout(timeout);
			}
		});
	}

	private async loadTranslationModel({ from, to }: LanguagesDirection): Promise<ModelBuffers> {
		const model = (await this.getModels({ from, to }))[0];
		const entries = await Promise.all(
			Object.entries(model.files).map(async ([part, file]) => {
				if (!file?.name) return [part, null] as const;
				try {
					return [part, await this.loadFile(file)] as const;
				} catch (cause) {
					const reason = cause instanceof Error ? cause.message : String(cause);
					throw new Error(`Could not fetch ${file.name} for ${from}->${to} model: ${reason}`);
				}
			}),
		);
		const files = Object.fromEntries(entries) as Record<string, ArrayBuffer | null>;

		let vocabs: ArrayBuffer[];
		if (files.vocab) vocabs = [files.vocab];
		else if (files.trgvocab && files.srcvocab) {
			vocabs = [files.srcvocab, files.trgvocab];
		} else {
			throw new Error(`Could not identify vocab files for ${from}->${to}`);
		}

		const modelFile = model.files.model;
		if (!modelFile || !files.model || !files.lex) {
			throw new Error(`Model registry is missing model/lex files for ${from}->${to}`);
		}
		const config: ModelConfig = {};
		if (modelFile.name.endsWith('intgemm8.bin')) {
			config['gemm-precision'] = 'int8shiftAll';
		}
		if (files.qualityModel) config['skip-cost'] = false;
		if (model.config) Object.assign(config, model.config);
		return {
			model: files.model,
			shortlist: files.lex,
			vocabs,
			qualityModel: files.qualityModel ?? null,
			config,
		};
	}
}