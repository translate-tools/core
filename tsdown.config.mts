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
		copy: ['README.md', 'LICENSE', 'CHANGELOG.md'],
	},
	{
		...sharedConfig,
		format: 'esm',
		outDir: 'dist/esm',
		clean: false,
		onSuccess: writeDistPackageMetadata,
		deps: {
			// `platform: 'neutral'` makes no runtime assumptions, so the resolver
			// cannot resolve `node:` built-ins (UNRESOLVED_IMPORT warnings). The
			// Node-only modules behind `Bergamot/node` rely on them at runtime;
			// externalize them up front — output is unchanged, warnings disappear.
			neverBundle: [/^node:/],
		},
	},
]);
