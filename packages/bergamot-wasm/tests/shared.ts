// Setup shared by the Bergamot WASM API contract tests: resource bootstrapping
// only. Targets the built artifacts in packages/bergamot-wasm/build — the
// files the docker recipe publishes — not the installed npm copy. Vitest
// collection skips the whole suite until those artifacts exist (see
// vitest.config.mts).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import createBergamotModule, {
	type BergamotAlignedMemory,
	type BergamotBlockingService,
	type BergamotEmscriptenModule,
	type BergamotWasmTranslationModel,
} from '../build/bergamot-translator-worker.js';

// Local structural mirrors — nothing is imported from outside this package.
export type BergamotDirection = { from: string; to: string };

export type ModelBuffers = {
	model: Uint8Array;
	shortlist: Uint8Array;
	vocabs: Uint8Array[];
	qualityModel: Uint8Array | null;
};

export const BUILD_DIR = fileURLToPath(new URL('../build/', import.meta.url));
export const WORKER_WASM_PATH = join(BUILD_DIR, 'bergamot-translator-worker.wasm');
export const WORKER_GLUE_PATH = join(BUILD_DIR, 'bergamot-translator-worker.js');
export const WORKER_CJS_PATH = join(BUILD_DIR, 'bergamot-translator-worker.cjs');

export const readWasmBytes = (): Promise<Uint8Array> => readFile(WORKER_WASM_PATH);

// ---------------------------------------------------------------------------
// Model cache: picks the intgemm.alphas model per direction from the Mozilla
// production registry, stores its parts under .cache/<from>-<to>/ once, and
// serves from disk afterwards. Integrity hashes are deliberately unchecked.
const REGISTRY_URL =
	'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';

const CACHE_DIR = fileURLToPath(new URL('../.cache/', import.meta.url));

type RegistryFile = { path: string };
type RegistryModel = {
	sourceLanguage: string;
	targetLanguage: string;
	files: Record<string, RegistryFile>;
};

// Registry part names vary across releases; classify case-insensitively.
const PART_PATTERNS = {
	model: /^model$/i,
	shortlist: /lex|shortlist/i,
	vocab: /vocab/i,
	quality: /quality/i,
} as const;

type Roles = {
	model: string;
	shortlist: string;
	vocabs: string[];
	quality?: string;
};

const downloadDecoded = async (url: string): Promise<Uint8Array> => {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} for ${url}`);
	}

	const raw = new Uint8Array(await response.arrayBuffer());

	// .gz suffix decides compression, mirroring the registry providers.
	return url.endsWith('.gz') ? gunzipSync(raw) : raw;
};

const selectRoles = async (direction: BergamotDirection): Promise<Roles> => {
	const response = await fetch(REGISTRY_URL);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} fetching ${REGISTRY_URL}`);
	}

	const registry = (await response.json()) as {
		baseUrl: string;
		models: Record<string, RegistryModel[]>;
	};
	const baseUrl = `${registry.baseUrl.replace(/\/+$/, '')}/`;

	for (const candidate of Object.values(registry.models).flat()) {
		if (
			candidate.sourceLanguage !== direction.from ||
			candidate.targetLanguage !== direction.to
		) {
			continue;
		}

		const entries: Array<[string, string]> = Object.entries(candidate.files).map(
			([part, file]) => [part, new URL(file.path, baseUrl).toString()],
		);

		// The suite's known-good YAML targets int8 alphas weights specifically.
		const model = entries.find(([part]) => PART_PATTERNS.model.test(part))?.[1];
		if (model === undefined || !/intgemm\.alphas/i.test(model)) {
			continue;
		}

		const vocabs = entries
			.filter(([part]) => PART_PATTERNS.vocab.test(part))
			.sort(([left], [right]) => left.localeCompare(right))
			.map(([, url]) => url);
		const shortlist = entries.find(([part]) => PART_PATTERNS.shortlist.test(part))?.[1];

		if (shortlist === undefined || vocabs.length === 0) {
			throw new Error(
				`Model for '${direction.from}'->'${direction.to}' lacks vocab or shortlist parts`,
			);
		}

		return {
			model,
			shortlist,
			vocabs,
			quality: entries.find(([part]) => PART_PATTERNS.quality.test(part))?.[1],
		};
	}

	throw new Error(
		`No intgemm.alphas model for '${direction.from}'->'${direction.to}' in the registry`,
	);
};

const cacheFiles = ({ model, shortlist, vocabs, quality }: Roles): Array<[string, string]> => {
	const qualityEntry: Array<[string, string]> =
		quality === undefined ? [] : [['qualityModel.bin', quality]];

	return [
		['model.bin', model],
		['shortlist.bin', shortlist],
		...vocabs.map((url, index): [string, string] => [`vocab-${index}.bin`, url]),
		...qualityEntry,
	];
};

/** Downloads once into .cache/<from>-<to>/, then serves purely from disk. */
export const getModelBuffers = async (direction: BergamotDirection): Promise<ModelBuffers> => {
	const roles = await selectRoles(direction);
	const directionDir = join(CACHE_DIR, `${direction.from}-${direction.to}`);
	await mkdir(directionDir, { recursive: true });

	await Promise.all(
		cacheFiles(roles).map(async ([fileName, url]) => {
			const target = join(directionDir, fileName);
			const existing = await readFile(target).catch(() => null);

			// Absence is the expected cold-cache state; empty files refetch too.
			if (existing === null || existing.byteLength === 0) {
				await writeFile(target, await downloadDecoded(url));
			}
		}),
	);

	const read = (fileName: string): Promise<Uint8Array> =>
		readFile(join(directionDir, fileName));

	return {
		model: await read('model.bin'),
		shortlist: await read('shortlist.bin'),
		vocabs: await Promise.all(roles.vocabs.map((_, index) => read(`vocab-${index}.bin`))),
		qualityModel: roles.quality === undefined ? null : await read('qualityModel.bin'),
	};
};

// Per-test budgets: wasm compilation plus first-run registry downloads.
export const TIMEOUT_MODEL_BOOT_MS = 180_000;
export const TIMEOUT_PIVOT_MODELS_MS = 240_000;
export const TIMEOUT_MODULE_INSTANTIATION_MS = 120_000;

export const EN_RU: BergamotDirection = { from: 'en', to: 'ru' };

export const RU_EN: BergamotDirection = { from: 'ru', to: 'en' };

// Leaked Cyrillic betrays broken pivoting or stale-cache serving.
export const CYRILLIC = /[\u0400-\u04FF]/;

// Known-good Marian settings for int8 alphas models; gemm-precision must
// match the model quantization.
export const MARIAN_CONFIG_YAML = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

export const cloneBuffers = (buffers: ModelBuffers): ModelBuffers => ({
	model: buffers.model.slice(0),
	shortlist: buffers.shortlist.slice(0),
	vocabs: buffers.vocabs.map((vocab) => vocab.slice(0)),
	qualityModel: buffers.qualityModel?.slice(0) ?? null,
});

/** Loads one direction: aligned buffer copies move into native ownership. */
export const loadRawModel = (
	wasm: BergamotEmscriptenModule,
	buffers: ModelBuffers,
	configYaml: string = MARIAN_CONFIG_YAML,
): BergamotWasmTranslationModel => {
	const aligned = (bytes: Uint8Array, alignmentSize: number): BergamotAlignedMemory => {
		const memory = new wasm.AlignedMemory(bytes.byteLength, alignmentSize);
		memory.getByteArrayView().set(bytes);
		return memory;
	};

	const vocabs = new wasm.AlignedMemoryList();
	buffers.vocabs.forEach((vocab) => {
		vocabs.push_back(aligned(vocab, 64));
	});

	return new wasm.TranslationModel(
		configYaml,
		aligned(buffers.model, 256),
		aligned(buffers.shortlist, 64),
		vocabs,
		buffers.qualityModel === null ? null : aligned(buffers.qualityModel, 64),
	);
};

export type SharedResources = {
	wasm: BergamotEmscriptenModule;
	buffers: ModelBuffers;
	model: BergamotWasmTranslationModel;
	service: BergamotBlockingService;
};

let bootPromise: Promise<SharedResources> | null = null;

/** One module plus one loaded en->ru model per test-file process. */
export const sharedResources = (): Promise<SharedResources> => {
	if (!bootPromise) {
		bootPromise = (async () => {
			const wasm = await createBergamotModule({ wasmBinary: await readWasmBytes() });
			const buffers = await getModelBuffers(EN_RU);
			const model = loadRawModel(wasm, buffers);
			const service = new wasm.BlockingService({ cacheSize: 0 });

			return { wasm, buffers, model, service };
		})();
	}

	return bootPromise;
};

export const disposeShared = async (): Promise<void> => {
	if (!bootPromise) {
		return;
	}

	const resources = await bootPromise.catch(() => null);
	if (resources === null) {
		return;
	}

	resources.service.delete();
	resources.model.delete();
};