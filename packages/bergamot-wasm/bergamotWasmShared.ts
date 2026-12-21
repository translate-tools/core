// Setup shared by the Bergamot WASM API contract tests: resource bootstrapping
// only. Targets the built artifacts in packages/bergamot-wasm/build — the
// files the docker recipe publishes — not the installed npm copy.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import createBergamotModule, {
	type BergamotAlignedMemory,
	type BergamotBlockingService,
	type BergamotEmscriptenModule,
	type BergamotWasmTranslationModel,
} from './build/bergamot-translator-worker.js';

// Local structural mirrors — nothing is imported from outside this package.
export type BergamotDirection = { from: string; to: string };

export type ModelBuffers = {
	model: ArrayBuffer;
	shortlist: ArrayBuffer;
	vocabs: ArrayBuffer[];
	qualityModel: ArrayBuffer | null;
};

export const WORKER_WASM_PATH = fileURLToPath(
	new URL('./build/bergamot-translator-worker.wasm', import.meta.url),
);

export const readWasmBytes = async (): Promise<Uint8Array> => {
	const file = await readFile(WORKER_WASM_PATH);
	return new Uint8Array(file.buffer, file.byteOffset, file.byteLength);
};

// ---------------------------------------------------------------------------
// Model cache: selects one intgemm.alphas model per direction from the
// Mozilla production registry, downloads its parts into
// packages/bergamot-wasm/.cache/<from>-<to>/ once, and serves from disk
// afterwards. Integrity hashes are deliberately not verified here.
const REGISTRY_URL =
	'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';

const CACHE_DIR = fileURLToPath(new URL('./.cache/', import.meta.url));

type RegistryFile = { path: string };
type RegistryModel = {
	sourceLanguage: string;
	targetLanguage: string;
	files: Record<string, RegistryFile>;
};

// Upstream part names differ from Marian's; aliasing mirrors the core provider.
const PART_ALIASES: Partial<Record<string, string>> = {
	lexicalShortlist: 'lex',
	srcVocab: 'srcvocab',
	trgVocab: 'trgvocab',
};

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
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

const selectRoleUrls = async (
	direction: BergamotDirection,
): Promise<Partial<Record<string, string>>> => {
	const response = await fetch(REGISTRY_URL);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} fetching ${REGISTRY_URL}`);
	}

	const registry = (await response.json()) as {
		baseUrl: string;
		models: Record<string, RegistryModel[]>;
	};
	const baseUrl = `${registry.baseUrl.replace(/\/+$/, '')}/`;

	for (const model of Object.values(registry.models).flat()) {
		if (model.sourceLanguage !== direction.from || model.targetLanguage !== direction.to) {
			continue;
		}

		const files: Partial<Record<string, string>> = {};
		for (const [part, file] of Object.entries(model.files)) {
			files[PART_ALIASES[part] ?? part] = new URL(file.path, baseUrl).toString();
		}

		// The suite's known-good YAML targets int8 alphas weights specifically.
		if (!/intgemm\.alphas/i.test(files.model ?? '')) {
			continue;
		}

		const vocabUrls =
			files.vocab !== undefined
				? [files.vocab]
				: files.srcvocab !== undefined && files.trgvocab !== undefined
					? [files.srcvocab, files.trgvocab]
					: [];

		if (files.model === undefined || files.lex === undefined || vocabUrls.length === 0) {
			throw new Error(
				`Model for '${direction.from}'->'${direction.to}' lacks model, shortlist or vocab parts`,
			);
		}

		const roles: Partial<Record<string, string>> = { model: files.model, shortlist: files.lex };
		vocabUrls.forEach((url, index) => {
			roles[`vocab-${index}`] = url;
		});
		if (files.qualityModel !== undefined) {
			roles.qualityModel = files.qualityModel;
		}

		return roles;
	}

	throw new Error(
		`No intgemm.alphas model for '${direction.from}'->'${direction.to}' in the registry`,
	);
};

/** Downloads once into .cache/<from>-<to>/, then serves purely from disk. */
export const getModelBuffers = async (direction: BergamotDirection): Promise<ModelBuffers> => {
	const roles = await selectRoleUrls(direction);

	const directionDir = join(CACHE_DIR, `${direction.from}-${direction.to}`);
	await mkdir(directionDir, { recursive: true });

	await Promise.all(
		Object.entries(roles).map(async ([role, url]) => {
			const target = join(directionDir, `${role}.bin`);
			const existing = await readFile(target).catch(() => null);

			// Absence is the expected cold-cache state; empty files refetch too.
			if (existing === null || existing.byteLength === 0) {
				await writeFile(target, await downloadDecoded(url));
			}
		}),
	);

	await writeFile(join(directionDir, 'meta.json'), JSON.stringify({ urls: roles }, null, 2));

	const readRole = async (role: string): Promise<ArrayBuffer> =>
		toArrayBuffer(new Uint8Array(await readFile(join(directionDir, `${role}.bin`))));

	const vocabCount = Object.keys(roles).filter((role) => role.startsWith('vocab-')).length;

	return {
		model: await readRole('model'),
		shortlist: await readRole('shortlist'),
		vocabs: await Promise.all(
			Array.from({ length: vocabCount }, (_, index) => readRole(`vocab-${index}`)),
		),
		qualityModel: roles.qualityModel === undefined ? null : await readRole('qualityModel'),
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
	const aligned = (buffer: ArrayBuffer, alignmentSize: number): BergamotAlignedMemory => {
		const memory = new wasm.AlignedMemory(buffer.byteLength, alignmentSize);
		memory.getByteArrayView().set(new Int8Array(buffer));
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
			const file = await readFile(WORKER_WASM_PATH);
			const wasmBinary: ArrayBuffer = file.buffer.slice(
				file.byteOffset,
				file.byteOffset + file.byteLength,
			) as ArrayBuffer;
			const wasm = await createBergamotModule({ wasmBinary });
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