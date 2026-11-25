import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

async function openItem(page: Page, name: string) {
	await page.goto('/inventory');
	await page.getByRole('link', { name, exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('a package barcode is added by typing and refused on a second package', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');

	await openItem(page, 'Flour, all-purpose');
	const flourField = page.getByLabel('Add barcode to 5 lb');
	await flourField.fill('036000291452');
	await flourField.press('Enter');
	await expect(page.getByText('Barcode 036000291452')).toBeVisible();
	await expect(flourField).toHaveValue('');

	await openItem(page, 'Sugar');
	const sugarField = page.getByLabel('Add barcode to 4 lb');
	await sugarField.fill('036000291452');
	await sugarField.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(
		'This barcode is already on Flour, all-purpose, 5 lb'
	);

	await sugarField.fill('036000291453');
	await sugarField.press('Enter');
	await expect(page.getByRole('alert')).toHaveText("That barcode didn't read right - try again");
});

test('the camera reads a barcode and turns off', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await page.addInitScript(() => {
		const w = window as unknown as { __streams: MediaStream[] };
		w.__streams = [];
		const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		navigator.mediaDevices.getUserMedia = async (constraints) => {
			const stream = await original(constraints);
			w.__streams.push(stream);
			return stream;
		};
	});
	const thirdParty: string[] = [];
	const wasm: string[] = [];
	page.on('request', (r) => {
		const url = new URL(r.url());
		if (url.hostname !== 'localhost') thirdParty.push(r.url());
		else if (url.pathname.endsWith('.wasm')) wasm.push(url.pathname);
	});

	await signIn(page, 'Owner', 'correct horse');
	await openItem(page, 'Sugar');
	const addForm = page.locator('form[action="?/addPackage"]');
	await addForm.getByLabel('Size').fill('10');
	await addForm.getByRole('button', { name: 'Scan' }).click();
	await expect(addForm.getByLabel('Barcode (optional)')).toHaveValue('4006381333931', {
		timeout: 20_000
	});
	await expect(addForm.getByRole('status')).toHaveText('Got it - press Add package');

	const states = await page.evaluate(() =>
		(window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) =>
			s.getTracks().map((t) => t.readyState)
		)
	);
	expect(states.length).toBeGreaterThan(0);
	expect(states.every((s) => s === 'ended')).toBe(true);
	await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);

	await addForm.getByRole('button', { name: 'Add package' }).click();
	await expect(
		page.locator('li', { hasText: '10 lb' }).getByText('Barcode 4006381333931')
	).toBeVisible();
	expect(thirdParty).toEqual([]);

	// Without a native EAN-13 detector (Chromium on Windows and Linux), the zxing wasm the app
	// serves itself did the decoding.
	const native = await page.evaluate(async () => {
		const BD = (
			window as unknown as { BarcodeDetector?: { getSupportedFormats(): Promise<string[]> } }
		).BarcodeDetector;
		return BD ? (await BD.getSupportedFormats()).includes('ean_13') : false;
	});
	if (!native) expect(wasm).toEqual([expect.stringMatching(/zxing_reader.*\.wasm$/)]);
});
