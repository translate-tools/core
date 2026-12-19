import 'dotenv/config';

import { defaultExclude, defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

const isHeadlessBrowser = process.env.HEADLESS_BROWSER !== 'off';

export default defineConfig({
	test: {
		globals: true,
		exclude: defaultExclude.concat(['dist/**']),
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
