import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const WORK_DIR = process.cwd();
const PKG_TGZ = '/pkg/anylang.tgz';
const CASES_DIR = path.join(WORK_DIR, 'cases');
const TSX_BIN = path.join(WORK_DIR, 'node_modules', '.bin', 'tsx');

if (!existsSync(PKG_TGZ)) {
	console.error(`Expected packed archive at ${PKG_TGZ}`);
	process.exit(1);
}

console.log(`==> Installing ${PKG_TGZ}...`);
execFileSync('npm', ['install', '--no-save', PKG_TGZ], {
	cwd: WORK_DIR,
	stdio: 'inherit',
});

const caseNames = readdirSync(CASES_DIR, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.sort();

const entryCandidates = ['run.mjs', 'run.ts', 'index.mjs', 'index.ts', 'index.cjs'];
let failed = 0;
let skipped = 0;

for (const caseName of caseNames) {
	const caseDir = path.join(CASES_DIR, caseName);
	const entry = entryCandidates.find((file) => existsSync(path.join(caseDir, file)));

	if (!entry) {
		skipped += 1;
		console.warn(`SKIP ${caseName}: no ${entryCandidates.join('/')} found`);
		continue;
	}

	console.log(`\n==> Running smoke case: ${caseName} (${entry})`);
	try {
		const command = entry.endsWith('.ts') ? TSX_BIN : 'node';
		execFileSync(command, [entry], { cwd: caseDir, stdio: 'inherit' });
		console.log(`PASS ${caseName}`);
	} catch (error) {
		failed += 1;
		console.error(`FAIL ${caseName}:`, error.message);
	}
}

const passed = caseNames.length - failed - skipped;
console.log(
	`\nSummary: ${passed} passed, ${failed} failed, ${skipped} skipped (of ${caseNames.length})`,
);
if (failed > 0) {
	process.exit(1);
}
