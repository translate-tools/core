import { z } from 'zod';

import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';
import { Fetcher } from '../../../../utils/fetcher/types';

import {
	LanguagesDirection,
	ModelBuffers,
	ModelConfig,
	TranslationModel,
	TranslationModelFileReference,
} from '../types';

export const DEFAULT_BERGAMOT_REGISTRY_URL =
	'https://bergamot.s3.amazonaws.com/models/index.json';

const fileReferenceSchema = z.object({
	name: z.string(),
	size: z.number(),
	expectedSha256Hash: z.string(),
});

const modelConfigSchema = z.record(z.string(), z.union([z.string(), z.boolean()]));

const registrySchema = z.record(
	z.string(),
	z.record(z.string(), z.union([fileReferenceSchema, modelConfigSchema])),
);

export type BergamotModelManagerOptions = {
	registryUrl?: string;
	downloadTimeout?: number;
	pivotLanguage?: string;
	fetcher?: Fetcher;
};

const isFileReference = (
	value: TranslationModelFileReference | ModelConfig | undefined,
): value is TranslationModelFileReference =>
	value !== undefined && 'name' in value && typeof value.name === 'string';

export class BergamotModelManager {
	private readonly registryUrl: string;
	private readonly downloadTimeout: number;
	private readonly pivotLanguage: string | undefined;
	private readonly fetcher: Fetcher;

	private registryPromise: Promise<TranslationModel[]> | null = null;
	private readonly buffers = new Map<string, Promise<ModelBuffers>>();
	private readonly models = new Map<string, Promise<TranslationModel[]>>();

	constructor(options: BergamotModelManagerOptions = {}) {
		this.registryUrl = options.registryUrl ?? DEFAULT_BERGAMOT_REGISTRY_URL;
		this.downloadTimeout = options.downloadTimeout ?? 60_000;
		this.pivotLanguage = 'pivotLanguage' in options ? options.pivotLanguage : 'en';
		this.fetcher = options.fetcher ?? basicFetcher;
	}

	public loadModelRegistry(): Promise<TranslationModel[]> {
		if (!this.registryPromise) {
			const promise = this.fetchModelRegistry();
			this.registryPromise = promise;
			promise.catch(() => {
				this.registryPromise = null;
			});
		}
		return this.registryPromise;
	}

	public getModels({ from, to }: LanguagesDirection): Promise<TranslationModel[]> {
		const key = JSON.stringify({ from, to });
		let modelPromise = this.models.get(key);
		if (!modelPromise) {
			modelPromise = this.findModels(from, to);
			this.models.set(key, modelPromise);
			modelPromise.catch(() => {
				this.models.delete(key);
			});
		}
		return modelPromise;
	}

	public getTranslationModel({ from, to }: LanguagesDirection): Promise<ModelBuffers> {
		const key = JSON.stringify({ from, to });
		let modelPromise = this.buffers.get(key);
		if (!modelPromise) {
			modelPromise = this.loadTranslationModel({ from, to });
			this.buffers.set(key, modelPromise);
			modelPromise.catch(() => {
				this.buffers.delete(key);
			});
		}
		return modelPromise;
	}

	private async fetchModelRegistry(): Promise<TranslationModel[]> {
		const response = await this.fetcher(this.registryUrl, { responseType: 'json' });
		if (!response.ok) {
			throw new Error(
				`Failed to load Bergamot model registry (status ${response.status})`,
			);
		}

		const parsed = registrySchema.parse(response.data);
		return Object.entries(parsed).map(([key, files]) => ({
			from: key.substring(0, 2),
			to: key.substring(2, 4),
			files: files as Record<string, TranslationModelFileReference | ModelConfig>,
		}));
	}

	private async findModels(from: string, to: string): Promise<TranslationModel[]> {
		const registry = await this.loadModelRegistry();
		const direct: TranslationModel[] = [];
		const outbound: TranslationModel[] = [];
		const inbound: TranslationModel[] = [];

		registry.forEach((model) => {
			if (model.from === from && model.to === to) {
				direct.push(model);
			} else if (this.pivotLanguage) {
				if (model.from === from && model.to === this.pivotLanguage) {
					outbound.push(model);
				} else if (model.to === to && model.from === this.pivotLanguage) {
					inbound.push(model);
				}
			}
		});

		if (direct.length > 0) return [direct[0]];
		if (outbound.length > 0 && inbound.length > 0) return [outbound[0], inbound[0]];

		throw new Error(`No model available to translate from '${from}' to '${to}'`);
	}

	private async loadTranslationModel({
		from,
		to,
	}: LanguagesDirection): Promise<ModelBuffers> {
		const registry = await this.loadModelRegistry();
		const entry = registry.find((model) => model.from === from && model.to === to);
		if (!entry) throw new Error(`No model for '${from}' -> '${to}'`);

		const { files } = entry;
		const downloadedEntries = await Promise.all(
			Object.entries(files).map(async ([part, file]) => {
				if (!isFileReference(file)) return [part, null] as const;
				const buffer = await this.downloadFile(file.name, { from, to });
				return [part, buffer] as const;
			}),
		);

		const buffers = Object.fromEntries(downloadedEntries) as Record<
			string,
			ArrayBuffer | null
		>;

		let vocabs: ArrayBuffer[];
		if (buffers.vocab) {
			vocabs = [buffers.vocab];
		} else if (buffers.trgvocab && buffers.srcvocab) {
			vocabs = [buffers.srcvocab, buffers.trgvocab];
		} else {
			throw new Error(`Could not identify vocab files for ${from}->${to} model`);
		}

		const config: ModelConfig = {};
		const modelFile = files.model;
		if (isFileReference(modelFile) && modelFile.name.endsWith('intgemm8.bin')) {
			config['gemm-precision'] = 'int8shiftAll';
		}
		if ('qualityModel' in files) config['skip-cost'] = false;
		if ('config' in files && !isFileReference(files.config)) {
			Object.assign(config, files.config);
		}

		if (!buffers.model || !buffers.lex) {
			throw new Error(`Missing model or shortlist buffer for ${from}->${to}`);
		}

		return {
			model: buffers.model,
			shortlist: buffers.lex,
			vocabs,
			qualityModel: buffers.qualityModel ?? null,
			config,
		};
	}

	private async downloadFile(
		url: string,
		direction: LanguagesDirection,
	): Promise<ArrayBuffer> {
		const controller = new AbortController();
		const timeout = this.downloadTimeout
			? setTimeout(() => {
					controller.abort();
				}, this.downloadTimeout)
			: null;

		try {
			const response = await this.fetcher(url, {
				responseType: 'arrayBuffer',
				signal: controller.signal,
			});
			if (!response.ok) {
				throw new Error(`HTTP ${response.status} ${response.statusText}`);
			}
			return response.data;
		} catch (cause) {
			throw new Error(
				`Could not fetch ${url} for ${direction.from}->${direction.to} model: ${
					cause instanceof Error ? cause.message : String(cause)
				}`,
			);
		} finally {
			if (timeout) clearTimeout(timeout);
		}
	}
}
