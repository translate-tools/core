import { z } from 'zod';

import type { Fetcher } from '../../../../utils/fetcher/types';

import {
	IBergamotRegistryProvider,
	RegistryModelFileReference,
	RegistryTranslationModel,
} from './types';

export const DEFAULT_MOZILLA_REGISTRY_URL =
	'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';

// Upstream file descriptor; unknown extra keys are stripped.
const mozillaFileSchema = z.object({
	path: z.string(),
	uncompressedSize: z.number().optional(),
	uncompressedHash: z.string().optional(),
});

const mozillaModelSchema = z.object({
	sourceLanguage: z.string(),
	targetLanguage: z.string(),
	files: z.record(z.string(), mozillaFileSchema),
	architecture: z.string().optional(),
	releaseStatus: z.string().nullish(),
});

// Intentionally strict: unexpected upstream shapes fail loudly instead of being silently dropped.
const mozillaRegistrySchema = z.object({
	baseUrl: z.string(),
	models: z.record(z.string(), z.array(mozillaModelSchema)),
});

type MozillaFile = z.infer<typeof mozillaFileSchema>;
type MozillaModelInput = z.infer<typeof mozillaModelSchema>;

export interface MozillaModelSelectionOptions {
	architecturePriority?: readonly string[];
	releaseStatusPriority?: readonly (string | null)[];
}

export interface MozillaRegistryProviderOptions extends MozillaModelSelectionOptions {
	registryUrl?: string;
}

// Upstream part names differ from the canonical Marian part names.
const FILE_PART_NAMES: Partial<Record<string, string>> = {
	lexicalShortlist: 'lex',
	srcVocab: 'srcvocab',
	trgVocab: 'trgvocab',
};

function getFileUrl(baseUrl: string, path: string): string {
	const base = `${baseUrl.replace(/\/+$/, '')}/`;

	return new URL(path, base).toString();
}

function normalizeFile(baseUrl: string, file: MozillaFile): RegistryModelFileReference {
	const compression = /\.gz(?:$|[?#])/i.test(file.path) ? 'gzip' : 'none';

	return {
		url: getFileUrl(baseUrl, file.path),
		compression,
		uncompressedSize: file.uncompressedSize,
		expectedSha256Hash: file.uncompressedHash,
	};
}

function normalizeModel(
	baseUrl: string,
	model: MozillaModelInput,
): RegistryTranslationModel {
	const files: Record<string, RegistryModelFileReference> = {};

	for (const [part, rawFile] of Object.entries(model.files)) {
		files[FILE_PART_NAMES[part] ?? part] = normalizeFile(baseUrl, rawFile);
	}

	return {
		from: model.sourceLanguage,
		to: model.targetLanguage,
		files,
		config: {},
		...(typeof model.architecture === 'string'
			? { architecture: model.architecture }
			: {}),
		...(typeof model.releaseStatus === 'string' || model.releaseStatus === null
			? { releaseStatus: model.releaseStatus }
			: {}),
	};
}

export function selectMozillaModel(
	models: readonly RegistryTranslationModel[],
	options: MozillaModelSelectionOptions = {},
): RegistryTranslationModel | undefined {
	if (models.length === 0) {
		return undefined;
	}

	const releaseStatuses = options.releaseStatusPriority ?? [];
	const architectures = options.architecturePriority ?? [];

	// First try exact combinations, respecting both priority orders.
	for (const releaseStatus of releaseStatuses) {
		for (const architecture of architectures) {
			const match = models.find(
				(model) =>
					model.releaseStatus === releaseStatus &&
					model.architecture === architecture,
			);

			if (match) {
				return match;
			}
		}
	}

	// Fall back to the preferred release status, regardless of architecture.
	for (const releaseStatus of releaseStatuses) {
		const match = models.find((model) => model.releaseStatus === releaseStatus);

		if (match) {
			return match;
		}
	}

	// Fall back to the preferred architecture, regardless of release status.
	for (const architecture of architectures) {
		const match = models.find((model) => model.architecture === architecture);

		if (match) {
			return match;
		}
	}

	// Always return an available model when one exists.
	return models[0];
}

export class MozillaBergamotRegistryProvider implements IBergamotRegistryProvider {
	private modelsPromise?: Promise<RegistryTranslationModel[]>;

	private readonly registryUrl: string;

	constructor(
		private readonly fetcher: Fetcher,
		private readonly options: MozillaRegistryProviderOptions = {},
	) {
		this.registryUrl = options.registryUrl ?? DEFAULT_MOZILLA_REGISTRY_URL;
	}

	getModels(): Promise<RegistryTranslationModel[]> {
		if (!this.modelsPromise) {
			this.modelsPromise = this.loadModels().catch((error: unknown) => {
				this.modelsPromise = undefined;
				throw error;
			});
		}

		return this.modelsPromise;
	}

	async getModel(
		from: string,
		to: string,
	): Promise<RegistryTranslationModel | undefined> {
		const models = await this.getModels();

		const candidates = models.filter(
			(model) => model.from === from && model.to === to,
		);

		return selectMozillaModel(candidates, this.options);
	}

	private async loadModels(): Promise<RegistryTranslationModel[]> {
		const response = await this.fetcher(this.registryUrl, {
			responseType: 'json',
		});

		if (!response.ok) {
			throw new Error(
				`Failed to fetch Mozilla model registry: ${response.status} ${response.statusText}`,
			);
		}

		const registry = mozillaRegistrySchema.parse(response.data);
		const models: RegistryTranslationModel[] = [];

		for (const candidates of Object.values(registry.models)) {
			for (const candidate of candidates) {
				models.push(normalizeModel(registry.baseUrl, candidate));
			}
		}

		if (models.length === 0) {
			throw new Error('Mozilla model registry contains no valid models');
		}

		return models;
	}
}
