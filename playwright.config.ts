import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Fresh data directory per run, shared by every serial test through one server.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cottage-e2e-'));

export default defineConfig({
	webServer: {
		command: 'npm run build && node build',
		url: 'http://localhost:4173/health',
		reuseExistingServer: false,
		timeout: 180_000,
		env: {
			DATA_DIR: dataDir,
			PORT: '4173',
			ORIGIN: 'http://localhost:4173',
			BODY_SIZE_LIMIT: '12M'
		}
	},
	testDir: 'tests/e2e',
	workers: 1,
	use: { baseURL: 'http://localhost:4173' },
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /phone\.spec\.ts/ },
		{
			name: 'phone',
			use: { ...devices['iPhone 13'] },
			testMatch: /phone\.spec\.ts/,
			dependencies: ['chromium']
		}
	]
});
