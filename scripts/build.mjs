import { execFileSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const ESM_DIR = path.join(DIST_DIR, 'esm');

const TSC_BIN = path.join(
	ROOT_DIR,
	'node_modules',
	'.bin',
	process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
);

const runTsc = (tsconfigPath) => {
	execFileSync(TSC_BIN, ['-p', tsconfigPath], {
		cwd: ROOT_DIR,
		stdio: 'inherit',
	});
};

const walkFiles = (dir, results = []) => {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkFiles(fullPath, results);
		} else {
			results.push(fullPath);
		}
	}
	return results;
};

const isExcludedSrcPath = (relativePath) => {
	const normalized = relativePath.split(path.sep).join('/');
	return (
		normalized.includes('/__tests__/') ||
		normalized.startsWith('__tests__/') ||
		normalized.includes('/bergamot-translator/') ||
		normalized.endsWith('.test.ts') ||
		normalized.endsWith('.test.tsx') ||
		normalized.endsWith('.test.js')
	);
};

/**
 * Copies non-TS source assets (.d.ts, .wasm) from `src/` into `targetDir`
 * while preserving directory structure. JS files in `src/` (such as `token.js`
 * and `bergamot-translator-worker.js`) are compiled directly by `tsc` (`allowJs: true`)
 * so they are emitted in the proper target module format (CJS in `dist/`, ESM in `dist/esm/`).
 */
const copyStaticAssets = (targetDir, { copyPrebuiltJs = false } = {}) => {
	const allowedExts = new Set(['.d.ts', '.wasm']);
	for (const fullPath of walkFiles(SRC_DIR)) {
		const relPath = path.relative(SRC_DIR, fullPath);
		if (isExcludedSrcPath(relPath)) continue;

		const isPrebuiltJs =
			copyPrebuiltJs &&
			relPath.split(path.sep).join('/') ===
				'translators/Bergamot/build/bergamot-translator-worker.js';
		const isMatch =
			isPrebuiltJs ||
			Array.from(allowedExts).some((ext) => relPath.endsWith(ext));
		if (!isMatch) continue;

		const destPath = path.join(targetDir, relPath);
		mkdirSync(path.dirname(destPath), { recursive: true });
		cpSync(fullPath, destPath);
	}
};

/**
 * Resolves an extensionless relative import specifier against emitted JS files
 * in `fileDir` so native Node.js ESM (`"type": "module"`) resolves it cleanly.
 */
const resolveEsmSpecifier = (fileDir, specifier) => {
	if (!specifier.startsWith('./') && !specifier.startsWith('../') && specifier !== '.') {
		return specifier;
	}

	const base = path.resolve(fileDir, specifier);

	// Already has an explicit file extension that exists on disk
	if (existsSync(base) && statSync(base).isFile()) {
		return specifier;
	}

	// Extensionless file import -> append .js
	if (existsSync(`${base}.js`) && statSync(`${base}.js`).isFile()) {
		return `${specifier}.js`;
	}

	// Directory import -> append /index.js
	if (existsSync(path.join(base, 'index.js'))) {
		const trimmed = specifier.endsWith('/') ? specifier.slice(0, -1) : specifier;
		return `${trimmed}/index.js`;
	}

	return specifier;
};

/**
 * Rewrites relative ESM import/export specifiers in `dist/esm/*.js` to include
 * explicit `.js` or `/index.js` extensions required by native Node.js ESM.
 */
const rewriteEsmSpecifiers = (rootDir) => {
	const staticPattern =
		/((?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"])([^'"]+)(['"])/g;
	const dynamicPattern = /(import\s*\(\s*['"])([^'"]+)(['"]\s*\))/g;

	for (const fullPath of walkFiles(rootDir)) {
		if (!fullPath.endsWith('.js')) continue;
		// Skip pre-built Emscripten glue
		if (fullPath.includes(`${path.sep}build${path.sep}`)) continue;

		const fileDir = path.dirname(fullPath);
		const original = readFileSync(fullPath, 'utf8');

		const updated = original
			.replace(staticPattern, (match, prefix, specifier, suffix) => {
				const resolved = resolveEsmSpecifier(fileDir, specifier);
				return `${prefix}${resolved}${suffix}`;
			})
			.replace(dynamicPattern, (match, prefix, specifier, suffix) => {
				const resolved = resolveEsmSpecifier(fileDir, specifier);
				return `${prefix}${resolved}${suffix}`;
			});

		if (updated !== original) {
			writeFileSync(fullPath, updated, 'utf8');
		}
	}
};

/**
 * Writes a cleaned `package.json` for publishing (stripping devDependencies,
 * build/test scripts, and husky config) plus meta files into `dist/`.
 */
const writeDistMetaFiles = () => {
	const rawPkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
	const {
		devDependencies: _devDeps,
		scripts: _scripts,
		'lint-staged': _lintStaged,
		...cleanPkg
	} = rawPkg;

	writeFileSync(
		path.join(DIST_DIR, 'package.json'),
		`${JSON.stringify(cleanPkg, null, '\t')}\n`,
		'utf8',
	);

	// Mark dist/esm as native ES modules for Node.js, bundlers, and publint
	writeFileSync(
		path.join(ESM_DIR, 'package.json'),
		`${JSON.stringify({ type: 'module' }, null, '\t')}\n`,
		'utf8',
	);

	for (const metaFile of ['README.md', 'LICENSE', 'CHANGELOG.md']) {
		const srcMeta = path.join(ROOT_DIR, metaFile);
		if (existsSync(srcMeta)) {
			cpSync(srcMeta, path.join(DIST_DIR, metaFile));
		}
	}
};

// 1. Clean dist/
rmSync(DIST_DIR, { recursive: true, force: true });
mkdirSync(ESM_DIR, { recursive: true });

// 2. Compile CJS -> dist/ (also compiles src/**/*.js like token.js and Emscripten glue into CJS)
console.log('==> Compiling CommonJS (dist/)...');
runTsc(path.join(ROOT_DIR, 'tsconfig.build.cjs.json'));
copyStaticAssets(DIST_DIR);

// 3. Compile ESM -> dist/esm/
console.log('==> Compiling ES Modules (dist/esm/)...');
runTsc(path.join(ROOT_DIR, 'tsconfig.build.esm.json'));
copyStaticAssets(ESM_DIR, { copyPrebuiltJs: true });
rewriteEsmSpecifiers(ESM_DIR);

// 4. Write dist/package.json, dist/esm/package.json, and meta files
writeDistMetaFiles();

console.log('==> Build complete!');
