// The screens in a build with no web server behind them: exported, given the test build's own
// transport and platform, and served as plain files.
import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../..');

export default defineConfig({
	webServer: {
		command: [
			'node scripts/export-screens.mjs dist-screens --overlay tests/screens/overlay',
			'cd dist-screens',
			'node ../node_modules/vite/bin/vite.js build --config ../tests/screens/vite.config.ts',
			'node ../tests/screens/serve.mjs build 4174'
		].join(' && '),
		cwd: repo,
		url: 'http://localhost:4174/',
		reuseExistingServer: false,
		timeout: 180_000
	},
	testDir: '.',
	outputDir: resolve(repo, 'test-results/screens'),
	use: { baseURL: 'http://localhost:4174', ...devices['Desktop Chrome'] }
});
