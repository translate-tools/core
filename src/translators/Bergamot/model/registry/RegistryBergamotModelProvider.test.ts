import type { Fetcher, FetcherRequestType } from '../../../../utils/fetcher/types';

import { LegacyBergamotRegistryProvider } from './LegacyBergamotRegistryProvider';
import { RegistryBergamotModelProvider } from './RegistryBergamotModelProvider';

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
};

const createMockFetcher = (): Fetcher =>
	(async (url: string, options: { responseType: FetcherRequestType }) => {
		if (options.responseType === 'json') {
			return {
				headers: new Map<string, string>(),
				ok: true,
				status: 200,
				statusText: 'OK',
				data: registryFixture,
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

const createProvider = (): RegistryBergamotModelProvider =>
	new RegistryBergamotModelProvider({
		registryProvider: new LegacyBergamotRegistryProvider({
			registryUrl: REGISTRY_URL,
			fetcher: createMockFetcher(),
		}),
		fetcher: createMockFetcher(),
		// Timeouts are meaningless in synchronous mocks.
		downloadTimeout: 0,
	});

describe('RegistryBergamotModelProvider', () => {
	test('derives Marian config for split-vocab intgemm8 model with quality model', async () => {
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

	test('supports single-vocab layout and prefers explicit registry config', async () => {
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
