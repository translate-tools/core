import { z } from 'zod';

import { basicFetcher } from '../../../../utils/fetcher/basicFetcher';
import type { Fetcher } from '../../../../utils/fetcher/types';

import {
	IBergamotRegistryProvider,
	ModelSelectionPreferences,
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
	// Selection signals; encoder/decoder parameters and other metrics are stripped as unused.
	modelStatistics: z.object({ parameters: z.number().optional() }).optional(),
	metrics: z.record(z.string(), z.record(z.string(), z.number())).optional(),
});

// Intentionally strict: unexpected upstream shapes fail loudly instead of being silently dropped.
const mozillaRegistrySchema = z.object({
	baseUrl: z.string(),
	models: z.record(z.string(), z.array(mozillaModelSchema)),
});

type MozillaFile = z.infer<typeof mozillaFileSchema>;
type MozillaModelInput = z.infer<typeof mozillaModelSchema>;

export interface BergamotMozillaRegistryProviderOptions {
	/** Fetcher for registry downloads. Defaults to `basicFetcher`. */
	fetcher?: Fetcher;

	registryUrl?: string;

	selection?: ModelSelectionPreferences;
}

// Quality-ranking signal: BLEU score from the `flores200-plus` benchmark attached to each
// candidate. BLEU (Bilingual Evaluation Understudy) measures machine translation against
// human reference translations on a 0–100 scale; higher means closer to reference-quality
// phrasing. It outranks size/architecture because it is measured per language pair, while
// footprint signals only correlate with quality indirectly. Scores are comparable between
// candidates of the SAME pair only — never across pairs. More: https://en.wikipedia.org/wiki/BLEU
const QUALITY_BENCHMARK = 'flores200-plus';

// Formal-release marker observed upstream; any other value (including null) counts as unofficial.
const RELEASED_STATUS = 'Release';

// Ranks reflect observed parameter counts (tiny < base-memory < base). Unknown values rank
// lowest but are never eliminated by ranking alone.
const ARCHITECTURE_RANK: Partial<Record<string, number>> = {
	tiny: 0,
	'base-memory': 1,
	base: 2,
};

const UNKNOWN_ARCHITECTURE_RANK = -1;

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

// Resolution metadata extracted before ranking; kept provider-local so the shared
// RegistryTranslationModel stays free of upstream-specific fields.
type CandidateMeta = {
	bleu?: number;
	paramCount?: number;
	archRank: number;
	isReleased: boolean;
	// Model-file uncompressed size; undefined when upstream omits it or the model part is absent.
	sizeBytes?: number;
	pathKey: string;
};

type Candidate = {
	model: RegistryTranslationModel;
	meta: CandidateMeta;
};

function normalizeCandidate(baseUrl: string, model: MozillaModelInput): Candidate {
	const files: Record<string, RegistryModelFileReference> = {};
	let sizeBytes: number | undefined;
	let pathKey = '';

	for (const [part, rawFile] of Object.entries(model.files)) {
		const normalizedPart = FILE_PART_NAMES[part] ?? part;
		const file = normalizeFile(baseUrl, rawFile);

		files[normalizedPart] = file;

		if (normalizedPart === 'model') {
			sizeBytes = file.uncompressedSize;
			pathKey = file.url;
		}
	}

	return {
		model: {
			from: model.sourceLanguage,
			to: model.targetLanguage,
			files,
			config: {},
		},
		meta: {
			bleu: model.metrics?.[QUALITY_BENCHMARK]?.bleu,
			paramCount: model.modelStatistics?.parameters,
			archRank:
				ARCHITECTURE_RANK[model.architecture ?? ''] ?? UNKNOWN_ARCHITECTURE_RANK,
			isReleased: model.releaseStatus === RELEASED_STATUS,
			sizeBytes,
			pathKey,
		},
	};
}

// Known values always outrank unknown ones; among known values, larger wins. NaN-safe.
function compareDescending(
	primary: number | undefined,
	secondary: number | undefined,
): number {
	if (primary === undefined || secondary === undefined) {
		return primary === secondary ? 0 : primary === undefined ? 1 : -1;
	}

	return secondary - primary;
}

// Strongest signal first: measured BLEU, then parameter count, then architecture rank,
// then formal release status, then size, then URL for determinism.
function compareCandidates(a: Candidate, b: Candidate): number {
	const bySignals =
		compareDescending(a.meta.bleu, b.meta.bleu) ||
		compareDescending(a.meta.paramCount, b.meta.paramCount) ||
		b.meta.archRank - a.meta.archRank ||
		Number(b.meta.isReleased) - Number(a.meta.isReleased) ||
		compareDescending(a.meta.sizeBytes, b.meta.sizeBytes);

	if (bySignals !== 0) {
		return bySignals;
	}

	if (a.meta.pathKey !== b.meta.pathKey) {
		return a.meta.pathKey < b.meta.pathKey ? -1 : 1;
	}

	return 0;
}

// Applies hard resource limits and ranks remaining candidates so each language direction
// resolves to exactly one model. Directions left without an affordable candidate throw.
function resolveCandidates(
	candidates: readonly Candidate[],
	preferences: ModelSelectionPreferences,
): RegistryTranslationModel[] {
	const groups = new Map<string, Candidate[]>();

	for (const candidate of candidates) {
		const key = `${candidate.model.from}-${candidate.model.to}`;
		const group = groups.get(key);

		if (group) {
			group.push(candidate);
		} else {
			groups.set(key, [candidate]);
		}
	}

	const resolved: RegistryTranslationModel[] = [];

	for (const [key, group] of groups) {
		// Candidates with unknown size survive: exceeding the cap cannot be proven.
		let affordable = group;

		const { maxModelBytes } = preferences;
		if (maxModelBytes !== undefined) {
			affordable = group.filter(
				(candidate) =>
					candidate.meta.sizeBytes === undefined ||
					candidate.meta.sizeBytes <= maxModelBytes,
			);
		}

		if (affordable.length === 0) {
			const sizes = group
				.map((candidate) => candidate.meta.sizeBytes ?? '?')
				.join(', ');

			throw new Error(
				`No Mozilla model within maxModelBytes=${preferences.maxModelBytes} for '${key}' (candidate sizes: ${sizes})`,
			);
		}

		const best = affordable.slice().sort(compareCandidates)[0];

		resolved.push(best.model);
	}

	return resolved;
}

export class BergamotMozillaRegistryProvider implements IBergamotRegistryProvider {
	private modelsPromise?: Promise<RegistryTranslationModel[]>;

	private readonly fetcher: Fetcher;
	private readonly registryUrl: string;
	private readonly selection: ModelSelectionPreferences;

	constructor(options: BergamotMozillaRegistryProviderOptions = {}) {
		this.fetcher = options.fetcher ?? basicFetcher;
		this.registryUrl = options.registryUrl ?? DEFAULT_MOZILLA_REGISTRY_URL;
		this.selection = options.selection ?? {};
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
		const candidates: Candidate[] = [];

		for (const candidateList of Object.values(registry.models)) {
			for (const candidate of candidateList) {
				candidates.push(normalizeCandidate(registry.baseUrl, candidate));
			}
		}

		if (candidates.length === 0) {
			throw new Error('Mozilla model registry contains no valid models');
		}

		return resolveCandidates(candidates, this.selection);
	}
}
