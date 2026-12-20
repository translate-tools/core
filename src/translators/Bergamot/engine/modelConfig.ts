import { ModelBuffers } from '../types';
import { YAML } from './YAML';

/**
 * Merges the effective Marian configuration for a model load.
 *
 * Precedence (lowest to highest): static Marian defaults, engine runtime
 * tuning, registry-supplied config. The `int8` GEMM alias is normalized last,
 * after the merge, so it also lifts registry-provided values.
 */
export function buildMarianConfig(
	buffers: ModelBuffers,
): Record<string, string | boolean | number> {
	const modelConfig = YAML.parse(`
		beam-size: 1
		normalize: 1.0
		word-penalty: 0
		cpu-threads: 0
		gemm-precision: int8shiftAlphaAll
		skip-cost: true
	`);

	const runtimeTuning = YAML.parse(`
		alignment: soft
		quiet: true
		quiet-translation: true
		max-length-break: 128
		mini-batch-words: 1024
		workspace: 128
		max-length-factor: 2.0
	`);

	// Runtime tuning lands before the registry config so supplied values win.
	Object.assign(modelConfig, runtimeTuning);

	if (buffers.config) {
		Object.assign(modelConfig, buffers.config);
	}

	if (modelConfig['gemm-precision'] === 'int8') {
		modelConfig['gemm-precision'] = 'int8shiftAll';
	}

	return modelConfig;
}
