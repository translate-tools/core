import type { Fetcher, FetcherRequestType } from '../../../../utils/fetcher/types';

import { BergamotLegacyRegistryProvider } from './BergamotLegacyRegistryProvider';
import {
	BergamotRegistryModelProvider,
	BergamotRegistryModelProviderOptions,
} from './BergamotRegistryModelProvider';

const REGISTRY_URL = 'https://registry.test/index.json';

const toBuffer = (text: string): ArrayBuffer => {
	const bytes = new TextEncoder().encode(text);
	const buffer = new ArrayBuffer(bytes.byteLength);

	new Uint8Array(buffer).set(bytes);

	return buffer;
};

const decode = (buffer: ArrayBuffer): string => new TextDecoder().decode(buffer);

// Mirrors the real legacy registry layout: 'uken' ships split vocabs, an
// intgemm8 model and a quality model; 'enru' ships a single vocab with an
// explicit config that must win over derived defaults.
const registryFixture = {
	uken: {
		model: { name: 'https://cdn.test/uken/model.intgemm8.bin', size: 10 },
		lex: { name: 'https://cdn.test/uken/lex.s2t.bin', size: 10 },
		srcvocab: { name: 'https://cdn.test/uken/vocab.src.spm', size: 10 },
		trgvocab: { name: 'https://cdn.test/uken/vocab.trg.spm', size: 10 },
		qualityModel: { name: 'https://cdn.test/uken/qe.tanh', size: 10 },
	},
	enru: {
		model: { name: 'https://cdn.test/enru/model.enru.intgemm8.bin', size: 10 },
		lex: { name: 'https://cdn.test/enru/lex.s2t.bin', size: 10 },
		vocab: { name: 'https://cdn.test/enru/vocab.enru.spm', size: 10 },
		config: { 'gemm-precision': 'float32' },
	},
};

const fileBodies: Record<string, string> = {
	'model.intgemm8.bin': 'MODEL-UKEN',
	'model.enru.intgemm8.bin': 'MODEL-ENRU',
	'lex.s2t.bin': 'LEX-SHORTLIST',
	'vocab.src.spm': 'SRC-VOCAB',
	'vocab.trg.spm': 'TRG-VOCAB',
	'vocab.enru.spm': 'ENRU-VOCAB',
	'qe.tanh': 'QUALITY-MODEL',
	'model.bin': 'abc',
	'lex.bin': 'abc',
	'vocab.spm': 'abc',
};

const createMockFetcher = (fixture: Record<string, unknown> = registryFixture): Fetcher =>
	(async (url: string, options: { responseType: FetcherRequestType }) => {
		if (options.responseType === 'json') {
			return {
				headers: new Map<string, string>(),
				ok: true,
				status: 200,
				statusText: 'OK',
				data: fixture,
			};
		}

		const fileName = url.slice(url.lastIndexOf('/') + 1);
		const body = fileBodies[fileName];

		if (body === undefined) {
			return {
				headers: new Map<string, string>(),
				ok: false,
				status: 404,
				statusText: 'Not Found',
				data: new ArrayBuffer(0),
			};
		}

		return {
			headers: new Map<string, string>(),
			ok: true,
			status: 200,
			statusText: 'OK',
			data: toBuffer(body),
		};
	}) as unknown as Fetcher;

const createProvider = (
	fixture: Record<string, unknown> = registryFixture,
	options: Partial<BergamotRegistryModelProviderOptions> = {},
): BergamotRegistryModelProvider =>
	new BergamotRegistryModelProvider({
		registryProvider: new BergamotLegacyRegistryProvider({
			registryUrl: REGISTRY_URL,
			fetcher: createMockFetcher(fixture),
		}),
		fetcher: createMockFetcher(fixture),
		// Timeouts are meaningless in synchronous mocks.
		downloadTimeout: 0,
		...options,
	});

describe('BergamotRegistryModelProvider', () => {
	test('derives Marian config from intgemm8 model and quality model', async () => {
		const buffers = await createProvider().getModel({ from: 'uk', to: 'en' });

		expect(decode(buffers.model)).toBe('MODEL-UKEN');
		expect(decode(buffers.shortlist)).toBe('LEX-SHORTLIST');
		expect(buffers.vocabs).toHaveLength(2);
		expect(decode(buffers.vocabs[0])).toBe('SRC-VOCAB');
		expect(decode(buffers.vocabs[1])).toBe('TRG-VOCAB');
		expect(buffers.qualityModel).not.toBeNull();
		expect(decode(buffers.qualityModel as ArrayBuffer)).toBe('QUALITY-MODEL');
		expect(buffers.config).toEqual({
			'gemm-precision': 'int8shiftAll',
			'skip-cost': false,
		});
	});

	test('supports single-vocab layout and explicit config precedence', async () => {
		const buffers = await createProvider().getModel({ from: 'en', to: 'ru' });

		expect(buffers.vocabs).toHaveLength(1);
		expect(decode(buffers.vocabs[0])).toBe('ENRU-VOCAB');
		expect(buffers.qualityModel).toBeNull();
		// Derived intgemm8 default is overridden by the explicit registry config.
		expect(buffers.config).toEqual({ 'gemm-precision': 'float32' });
	});

	test('exposes registry directions via getAvailableModels', async () => {
		const available = await createProvider().getAvailableModels();

		expect(available).toContainEqual({ from: 'uk', to: 'en' });
		expect(available).toContainEqual({ from: 'en', to: 'ru' });
	});
});

// SHA-256 of the string 'abc' (published FIPS 180-4 vector), which every
// integrity-fixture file below serves. Literal constants keep expectations
// independent of the implementation under test.
const ABC_DIGEST = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

const baseEntry = {
	model: {
		name: 'https://cdn.test/integrity/model.bin',
		size: 3,
		expectedSha256Hash: ABC_DIGEST,
	},
	lex: {
		name: 'https://cdn.test/integrity/lex.bin',
		size: 3,
		expectedSha256Hash: ABC_DIGEST,
	},
	vocab: {
		name: 'https://cdn.test/integrity/vocab.spm',
		size: 3,
		expectedSha256Hash: ABC_DIGEST,
	},
};

const integrityFixture = { enru: baseEntry };

// Same entry with exactly one deliberate defect each.
const wrongHashFixture = {
	enru: {
		...baseEntry,
		model: { ...baseEntry.model, expectedSha256Hash: 'f'.repeat(64) },
	},
};

const missingHashFixture = {
	enru: {
		...baseEntry,
		// Explicit undefined stands for a registry entry that provided no hash.
		model: { ...baseEntry.model, expectedSha256Hash: undefined },
	},
};

const malformedHashFixture = {
	enru: {
		...baseEntry,
		model: { ...baseEntry.model, expectedSha256Hash: 'not-a-digest' },
	},
};

const loadIntegrityModel = (fixture: Record<string, unknown>, verifyIntegrity = true) =>
	createProvider(fixture, { verifyIntegrity }).getModel({ from: 'en', to: 'ru' });

describe('BergamotRegistryModelProvider integrity verification', () => {
	test('default-off ignores even deliberately wrong hashes', async () => {
		await expect(loadIntegrityModel(wrongHashFixture, false)).resolves.toBeDefined();
	});

	test('accepts downloads whose digests match declared hashes', async () => {
		await expect(loadIntegrityModel(integrityFixture)).resolves.toBeDefined();
	});

	test('rejects a digest mismatch with an explanatory error', async () => {
		await expect(loadIntegrityModel(wrongHashFixture)).rejects.toThrow(
			/Integrity check failed for https:\/\/cdn\.test\/integrity\/model\.bin/,
		);
	});

	test('requires the hash field when enforcement is on', async () => {
		await expect(loadIntegrityModel(missingHashFixture)).rejects.toThrow(
			/provides none/,
		);
	});

	test('rejects malformed hash metadata', async () => {
		await expect(loadIntegrityModel(malformedHashFixture)).rejects.toThrow(
			/not a 64-character hex digest/,
		);
	});

	test('warns and degrades when crypto.subtle is unavailable', async () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		onTestFinished(() => {
			warnSpy.mockRestore();
			vi.unstubAllGlobals();
		});

		vi.stubGlobal('crypto', undefined);

		await expect(loadIntegrityModel(wrongHashFixture)).resolves.toBeDefined();

		expect(warnSpy).toHaveBeenCalledWith(
			expect.stringContaining('crypto.subtle is unavailable'),
		);
	});
});
