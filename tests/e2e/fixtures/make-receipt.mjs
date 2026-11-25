// Makes receipt.jpg: a 3000 x 2400 JPEG drawn like a till receipt, large enough that the
// browser's 2000 px downscale runs, and small enough (under 1 MB) to keep in the repo.
// Not run by the tests. Usage: node tests/e2e/fixtures/make-receipt.mjs [output path]
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = process.argv[2] ?? path.join(import.meta.dirname, 'receipt.jpg');

const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	const base64 = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 3000;
		canvas.height = 2400;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#f4f1ea';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = '#222';
		ctx.font = 'bold 120px monospace';
		ctx.fillText('COSTCO WHOLESALE', 300, 300);
		ctx.font = '90px monospace';
		const rows = [
			['PECANS 2 LB', '15.00'],
			['SHEET PAN', '12.00'],
			['COUPON', '-1.00'],
			['PERSONAL ITEMS', '14.00'],
			['TOTAL', '40.00']
		];
		rows.forEach(([name, amount], i) => {
			const y = 600 + i * 260;
			ctx.fillText(name, 300, y);
			ctx.fillText(amount, 2300, y);
		});
		return canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
	});
	writeFileSync(out, Buffer.from(base64, 'base64'));
	console.log(`Wrote ${out}`);
} finally {
	await browser.close();
}
