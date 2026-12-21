import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

import { WORKER_CJS_PATH, WORKER_WASM_PATH } from './shared.js';

const requireFromHere = createRequire(import.meta.url);

describe('build artifacts', () => {
	test('CJS glue exposes the factory function', () => {
		const factory: unknown = requireFromHere(WORKER_CJS_PATH);

		expect(typeof factory).toBe('function');
	});

	test('the shipped WASM binary exists and is non-empty', () => {
		const declaredSize: unknown = statSync(WORKER_WASM_PATH).size;

		expect(typeof declaredSize).toBe('number');
		expect(declaredSize as number).toBeGreaterThan(0);
	});
});