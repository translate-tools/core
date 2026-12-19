import { z } from 'zod';

import { Fetcher } from '../../../../utils/fetcher/types';

import {
	LanguagesDirection,
	ModelBuffers,
	ModelConfig,
	TranslationModel,
	TranslationModelFileReference,
} from '../types';
import { IBergamotModelProvider } from './types';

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

export type RegistryBergamotModelProviderOptions = {
	/**
	 * URL of the Bergamot JSON model registry (e.g. `DEFAULT_BERGAMOT_REGISTRY_URL`).
	 */
	registryUrl: string;

	/**
	 * HTTP fetcher used to download the registry JSON and model binary files.
	 */
	fetcher: Fetcher;

	/**
	 * Optional timeout in milliseconds for each model file download.
	 * Pass `0` to disable timeouts.
	 */
	downloadTimeout?: number;
};

const isFileReference = (
	value: TranslationModelFileReference | ModelConfig | undefined,
): value is TranslationModelFileReference =>
	value !== undefined && 'name' in value && typeof value.name === 'string';

/**
 * Fetches available direct models and downloads model binaries from a remote
 * Bergamot JSON registry over HTTP.
 *
 * Performs no persistent caching and no language pivoting; compose with
 * `CachedBergamotModelProvider` and `BergamotModelRouter` for those features.
 */
export class RegistryBergamotModelProvider implements IBergamotModelProvider {
	private readonly registryUrl: string;
	private readonly fetcher: Fetcher;
	private readonly downloadTimeout: number;

	private registryPromise: Promise<TranslationModel[]> | null = null;
	private readonly inFlightDownloads = new Map<string, Promise<ModelBuffers>>();

	constructor(options: RegistryBergamotModelProviderOptions) {
		this.registryUrl = options.registryUrl;
		this.fetcher = options.fetcher;
		this.downloadTimeout = options.downloadTimeout ?? 60_000;
	}

	public async getAvailableModels(): Promise<LanguagesDirection[]> {
		const registry = await this.loadRegistry();
		return registry.map(({ from, to }) => ({ from, to }));
	}

	public getModel(direction: LanguagesDirection): Promise<ModelBuffers> {
		const key = JSON.stringify(direction);
		let pending = this.inFlightDownloads.get(key);
		if (!pending) {
			pending = (async () => {
				try {
					return await this.downloadModel(direction);
				} finally {
					this.inFlightDownloads.delete(key);
				}
			})();
			this.inFlightDownloads.set(key, pending);
		}
		return pending;
	}

	private loadRegistry(): Promise<TranslationModel[]> {
		if (!this.registryPromise) {
			const promise = this.fetchRegistry();
			this.registryPromise = promise;
			promise.catch(() => {
				this.registryPromise = null;
			});
		}
		return this.registryPromise;
	}

	private async fetchRegistry(): Promise<TranslationModel[]> {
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

	private async downloadModel({ from, to }: LanguagesDirection): Promise<ModelBuffers> {
		const registry = await this.loadRegistry();
		const entry = registry.find((model) => model.from === from && model.to === to);
		if (!entry) {
			throw new Error(`No model for '${from}' -> '${to}' in registry`);
		}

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
