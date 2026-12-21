import { z } from 'zod';

import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';
import { Fetcher } from '../../../../utils/fetcher/types';

import {
	IBergamotRegistryProvider,
	RegistryModelFileReference,
	RegistryTranslationModel,
} from './types';

export const DEFAULT_BERGAMOT_REGISTRY_URL =
	'https://bergamot.s3.amazonaws.com/models/index.json';

// Language-direction registry key schema, e.g. 'enru' or 'en-ru'.
const directionKeySchema = z.string().regex(/^[a-z]{2}-?[a-z]{2}$/i);

// One legacy file descriptor; `name` is a full URL in this registry.
const fileSchema = z.object({
	name: z.string(),
	size: z.number().optional(),
	expectedSha256Hash: z.string().optional(),
});

// One language pair: canonical Marian parts plus an optional explicit config.
// Unknown keys are stripped so additive upstream drift cannot break parsing.
const entrySchema = z.object({
	model: fileSchema,
	lex: fileSchema,
	vocab: fileSchema.optional(),
	srcvocab: fileSchema.optional(),
	trgvocab: fileSchema.optional(),
	qualityModel: fileSchema.optional(),
	config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
});

// Canonical Marian parts consumed downstream; zod strips everything else.
const MODEL_PARTS = [
	'model',
	'lex',
	'vocab',
	'srcvocab',
	'trgvocab',
	'qualityModel',
] as const;

const registrySchema = z.record(directionKeySchema, entrySchema);

// 'enru' and 'en-ru' both denote from='en', to='ru'.
function parseDirection(key: string): { from: string; to: string } {
	const letters = key.replace('-', '');

	return {
		from: letters.slice(0, 2).toLowerCase(),
		to: letters.slice(2).toLowerCase(),
	};
}

export type LegacyBergamotRegistryProviderOptions = {
	/** Defaults to `DEFAULT_BERGAMOT_REGISTRY_URL`. */
	registryUrl?: string;

	/** Defaults to `basicFetcher`. */
	fetcher?: Fetcher;

	/**
	 * Base URL for resolving relative file names.
	 * Defaults to the directory containing the registry.
	 */
	baseUrl?: string;
};

export class LegacyBergamotRegistryProvider implements IBergamotRegistryProvider {
	private readonly registryUrl: string;
	private readonly baseUrl: string;
	private readonly fetcher: Fetcher;

	constructor(options: LegacyBergamotRegistryProviderOptions = {}) {
		this.registryUrl = options.registryUrl ?? DEFAULT_BERGAMOT_REGISTRY_URL;
		this.baseUrl = options.baseUrl ?? new URL('.', this.registryUrl).toString();
		this.fetcher = options.fetcher ?? basicFetcher;
	}

	public async getModels(): Promise<RegistryTranslationModel[]> {
		const response = await this.fetcher(this.registryUrl, {
			responseType: 'json',
		});

		if (!response.ok) {
			throw new Error(
				`Failed to load legacy Bergamot registry (status ${response.status})`,
			);
		}

		const registry = registrySchema.parse(response.data);

		return Object.entries(registry).map(([key, entry]) => {
			const files: Record<string, RegistryModelFileReference> = {};

			for (const part of MODEL_PARTS) {
				const file = entry[part];

				// Optional parts are absent unless the registry provides them.
				if (!file) {
					continue;
				}

				const url = new URL(file.name, this.baseUrl).toString();

				files[part] = {
					url,
					compression: url.endsWith('.gz') ? 'gzip' : 'none',
					size: file.size,
					expectedSha256Hash: file.expectedSha256Hash,
				};
			}

			return {
				...parseDirection(key),
				files,
				config: entry.config ?? {},
			};
		});
	}
}
