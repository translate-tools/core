import assert from 'node:assert/strict';

import { chromium } from 'playwright';
import { build, preview } from 'vite';

const root = process.cwd();

await build({
	root,
	logLevel: 'warn',
	build: {
		rollupOptions: {
			onwarn(warning, warn) {
				if (warning.code === 'INVALID_ANNOTATION') return;
				warn(warning);
			},
		},
	},
});

const server = await preview({
	root,
	preview: { port: 4173, strictPort: false },
});
const url = server.resolvedUrls.local[0];

const browser = await chromium.launch({ headless: true });
try {
	const page = await browser.newPage();
	page.on('pageerror', (err) => console.error('Browser pageerror:', err));

	await page.goto(url);
	await page.waitForFunction(() => window.__SMOKE_RESULT__ !== undefined, null, {
		timeout: 120_000,
	});

	const outcome = await page.evaluate(() => window.__SMOKE_RESULT__);
	assert.equal(outcome.ok, true, `Browser translation failed: ${outcome.error}`);
	// Custom assets were actually passed, not left to bundler-resolved defaults
	assert.match(outcome.workerUrl, /\.js$/);
	assert.match(outcome.wasmUrl, /\.wasm$/);

	assert.match(outcome.result.toLowerCase(), /привет|здравствуй|мир/);
	console.log(
		'Vite custom assets translated:',
		outcome.result,
		`(worker: ${outcome.workerUrl}, wasm: ${outcome.wasmUrl})`,
	);
} finally {
	await browser.close();
	server.httpServer.close();
}
