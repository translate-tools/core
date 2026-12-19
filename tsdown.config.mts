import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig, type UserConfig } from 'tsdown';

const sharedConfig: UserConfig = {
	entry: [
		'src/**/*.ts',
		'!src/**/*.test.ts',
		'!src/**/__tests__/**',
		'!src/**/*.d.ts',
	],
	root: 'src',
	unbundle: true,
	dts: true,
	sourcemap: true,
	platform: 'neutral',
	deps: {
		// Ignore conditional node imports
		// We expect that all these imports will be under condition
		neverBundle: ['fs', 'path'],
	},
	target: 'es2020',
	outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
	checks: {
		legacyCjs: false,
	},
};

const writeDistPackageMetadata = () => {
	const rawPkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<
		string,
		unknown
	>;
	const {
		devDependencies: _devDeps,
		scripts: _scripts,
		'lint-staged': _lintStaged,
		...cleanPkg
	} = rawPkg;

	writeFileSync(
		join('dist', 'package.json'),
		`${JSON.stringify(cleanPkg, null, '\t')}\n`,
		'utf8',
	);
	writeFileSync(
		join('dist', 'esm', 'package.json'),
		`${JSON.stringify({ type: 'module' }, null, '\t')}\n`,
		'utf8',
	);
};

export default defineConfig([
	{
		...sharedConfig,
		format: 'cjs',
		outDir: 'dist',
		clean: true,
		copy: [
			'README.md',
			'LICENSE',
			'CHANGELOG.md',
			{
				from: 'src/translators/Bergamot/build/bergamot-translator-worker.wasm',
				to: 'dist/translators/Bergamot/build',
			},
		],
	},
	{
		...sharedConfig,
		format: 'esm',
		outDir: 'dist/esm',
		clean: false,
		copy: [
			{
				from: 'src/translators/Bergamot/build/bergamot-translator-worker.wasm',
				to: 'dist/esm/translators/Bergamot/build',
			},
		],
		onSuccess: writeDistPackageMetadata,
	},
]);
