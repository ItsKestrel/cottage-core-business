// Renders src/lib/assets/favicon.svg to the app's PNG icons with Playwright's chromium.
// Run once: node scripts/make-icons.mjs (the PNGs are committed).
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const svg = readFileSync(new URL('../src/lib/assets/favicon.svg', import.meta.url), 'utf8');
const out = fileURLToPath(new URL('../static/icons/', import.meta.url));
mkdirSync(out, { recursive: true });

// The light theme's --bg in src/app.css.
const BG = '#fffdf8';

/** pad is the share of each side left empty; maskable icons keep 20% for the safe zone. */
const icons = [
	{ file: 'icon-192.png', size: 192, pad: 0.06, bg: 'transparent' },
	{ file: 'icon-512.png', size: 512, pad: 0.06, bg: 'transparent' },
	{ file: 'maskable-512.png', size: 512, pad: 0.2, bg: BG },
	{ file: 'apple-touch-icon.png', size: 180, pad: 0.12, bg: BG }
];

const browser = await chromium.launch();
try {
	for (const { file, size, pad, bg } of icons) {
		const page = await browser.newPage({ viewport: { width: size, height: size } });
		const inner = Math.round(size * (1 - 2 * pad));
		await page.setContent(
			`<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:${bg}">` +
				`<div style="width:${inner}px;height:${inner}px;display:flex;align-items:center;justify-content:center">` +
				svg.replace(
					'<svg ',
					'<svg style="max-width:100%;max-height:100%;width:100%;height:100%" '
				) +
				`</div></body></html>`
		);
		await page.screenshot({
			path: join(out, file),
			omitBackground: bg === 'transparent'
		});
		await page.close();
		console.log('wrote', file);
	}
} finally {
	await browser.close();
}
