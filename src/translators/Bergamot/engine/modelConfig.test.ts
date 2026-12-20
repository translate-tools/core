import { ModelBuffers } from '../types';

import { buildMarianConfig } from './modelConfig';

const buffersWith = (config?: Record<string, string | boolean>): ModelBuffers => ({
	model: new ArrayBuffer(4),
	shortlist: new ArrayBuffer(4),
	vocabs: [new ArrayBuffer(2)],
	qualityModel: null,
	config,
});

describe('buildMarianConfig precedence', () => {
	test('Registry values survive instead of being crushed by defaults', () => {
		const config = buildMarianConfig(
			buffersWith({ workspace: '512', 'max-length-break': '64' }),
		);

		expect(config['workspace']).toBe('512');
		expect(config['max-length-break']).toBe('64');
	});

	test('Engine defaults apply when the registry supplies nothing', () => {
		const config = buildMarianConfig(buffersWith());

		expect(config['workspace']).toBe('128');
		expect(config['skip-cost']).toBe('true');
	});

	test('Normalizes the int8 GEMM alias after merging registry config', () => {
		const config = buildMarianConfig(buffersWith({ 'gemm-precision': 'int8' }));

		expect(config['gemm-precision']).toBe('int8shiftAll');
	});

	test('Keeps core Marian defaults intact', () => {
		const config = buildMarianConfig(buffersWith());

		expect(config['beam-size']).toBe('1');
		expect(config['gemm-precision']).toBe('int8shiftAlphaAll');
	});
});
