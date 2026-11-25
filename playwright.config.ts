import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeBarcodeVideo } from './tests/e2e/fixtures/make-barcode-video.mjs';

// Fresh data directory per run, shared by every serial test through one server.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cottage-e2e-'));
// Fake camera for the scanning tests: a video of one EAN-13 barcode, beside the data directory.
const barcodeVideo = path.join(path.dirname(dataDir), `${path.basename(dataDir)}-barcode.y4m`);
makeBarcodeVideo(barcodeVideo);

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
		{
			name: 'chromium',
			use: {
				...devices['Desktop Chrome'],
				launchOptions: {
					args: [
						'--use-fake-device-for-media-stream',
						'--use-fake-ui-for-media-stream',
						`--use-file-for-fake-video-capture=${barcodeVideo}`
					]
				}
			},
			testIgnore: /phone\.spec\.ts/
		},
		{
			name: 'phone',
			use: { ...devices['iPhone 13'] },
			testMatch: /phone\.spec\.ts/,
			dependencies: ['chromium']
		}
	]
});
