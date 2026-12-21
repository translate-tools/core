import 'dotenv/config';

import { existsSync } from 'node:fs';

import { defaultExclude, defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

const isHeadlessBrowser = process.env.HEADLESS_BROWSER !== 'off';

// The bergamot WASM contract tests statically import generated build
// artifacts; they are excluded from collection until built (paths resolve
// from the repo-root cwd). Rebuild with: make -C packages/bergamot-wasm build
const bergamotArtifactsReady =
	existsSync('packages/bergamot-wasm/build/bergamot-translator-worker.js') &&
	existsSync('packages/bergamot-wasm/build/bergamot-translator-worker.wasm');

export default defineConfig({
	test: {
		globals: true,
		exclude: defaultExclude.concat(
			['dist/**'],
			...(bergamotArtifactsReady ? [] : ['./packages/bergamot-wasm/tests/**']),
		),
		projects: [
			{
				extends: true,
				test: {
					name: 'node',
					environment: 'node',
					exclude: ['./**/*.browser.test.ts'],
				},
			},
			{
				extends: true,
				test: {
					name: 'browser',
					include: ['./**/*.browser.test.ts'],
					browser: {
						enabled: true,
						headless: isHeadlessBrowser,
						instances: [{ browser: 'chromium' }],
						provider: playwright({
							launchOptions: {
								executablePath: process.env.PLAYWRIGHT_BROWSER_PATH,
								headless: isHeadlessBrowser,
							},
						}),
					},
				},
			},
		],
	},
});
