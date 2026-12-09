import { expect, test, type Page } from '@playwright/test';
import { addRow, itemRows, itemsSection, lineSheet, sheetDone } from './expense-lines';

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

/** The item page's Packages tab, where the barcode forms are. */
async function openPackages(page: Page) {
	await page
		.getByRole('navigation', { name: 'Item' })
		.getByRole('link', { name: 'Packages' })
		.click();
	await expect(page).toHaveURL(/\?tab=packages$/);
}

/** Opens the Add package sheet from the Packages tab and returns its form. */
async function addPackageForm(page: Page) {
	await openPackages(page);
	await page.getByRole('link', { name: '+ Add package' }).click();
	return page.getByRole('dialog', { name: 'Add package' }).locator('form[action$="/addPackage"]');
}

test('a package barcode is added by typing and refused on a second package', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');

	await openItem(page, 'Flour, all-purpose');
	await openPackages(page);
	const flourField = page.getByLabel('Add barcode to 5 lb');
	await flourField.fill('036000291452');
	await flourField.press('Enter');
	await expect(page.getByText('Barcode 036000291452')).toBeVisible();
	await expect(flourField).toHaveValue('');

	await openItem(page, 'Sugar');
	await openPackages(page);
	const sugarField = page.getByLabel('Add barcode to 4 lb');
	await sugarField.fill('036000291452');
	await sugarField.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(
		'This barcode is already on Flour, all-purpose, 5 lb'
	);
	// The refusal replaces the "Adding barcode..." progress line.
	const sugarStatus = page
		.locator('form[action$="/addBarcode"]')
		.filter({ has: sugarField })
		.getByRole('status');
	await expect(sugarStatus).toHaveText('');

	await sugarField.fill('036000291453');
	await sugarField.press('Enter');
	await expect(page.getByRole('alert')).toHaveText("That barcode didn't read right - try again");
});

/** Collects every camera stream the page opens on window.__streams. */
async function watchStreams(page: Page) {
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
}

const trackStates = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) =>
			s.getTracks().map((t) => t.readyState)
		)
	);

const nativeEan13 = (page: Page) =>
	page.evaluate(async () => {
		const BD = (
			window as unknown as { BarcodeDetector?: { getSupportedFormats(): Promise<string[]> } }
		).BarcodeDetector;
		return BD ? (await BD.getSupportedFormats()).includes('ean_13') : false;
	});

test.describe(() => {
	// page.route can't see requests the service worker answers from its cache.
	test.use({ serviceWorkers: 'block' });

	test('a decoder that fails to load turns the camera off and says so', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
		await watchStreams(page);
		const thirdParty: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).hostname !== 'localhost') thirdParty.push(r.url());
		});
		let blocked = 0;
		await page.route(/zxing_reader.*\.wasm$/, (route) => {
			blocked++;
			return route.abort();
		});

		await signIn(page, 'Owner', 'correct horse');
		await openItem(page, 'Sugar');
		test.skip(await nativeEan13(page), 'This browser decodes natively, without the wasm');
		const addForm = await addPackageForm(page);
		await addForm.getByRole('button', { name: 'Scan' }).click();
		await expect(addForm.getByRole('alert')).toHaveText(
			"The camera didn't start - type the barcode instead."
		);
		await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
		const states = await trackStates(page);
		expect(states.length).toBeGreaterThan(0);
		expect(states.every((s) => s === 'ended')).toBe(true);
		expect(blocked).toBeGreaterThan(0);
		await expect(addForm.getByLabel('Barcode (optional)')).toHaveValue('');
		// Even after the failed load is purged, nothing falls back to a CDN.
		expect(thirdParty).toEqual([]);
	});
});

test('the camera reads a barcode and turns off', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await watchStreams(page);
	const thirdParty: string[] = [];
	const wasm: string[] = [];
	page.on('request', (r) => {
		const url = new URL(r.url());
		if (url.hostname !== 'localhost') thirdParty.push(r.url());
		else if (url.pathname.endsWith('.wasm')) wasm.push(url.pathname);
	});

	await signIn(page, 'Owner', 'correct horse');
	await openItem(page, 'Sugar');
	const addForm = await addPackageForm(page);
	await addForm.getByLabel('Size').fill('10');
	await addForm.getByRole('button', { name: 'Scan' }).click();
	await expect(addForm.getByLabel('Barcode (optional)')).toHaveValue('4006381333931', {
		timeout: 20_000
	});
	await expect(addForm.getByRole('status')).toHaveText('Got it - press Add package');

	const states = await trackStates(page);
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
	if (!(await nativeEan13(page)))
		expect(wasm).toEqual([expect.stringMatching(/zxing_reader.*\.wasm$/)]);
});

test('Inventory Scan opens the item for a known code', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await signIn(page, 'Owner', 'correct horse');
	// The fake camera keeps showing the barcode attached to Sugar's 10 lb package.
	await openItem(page, 'Sugar');
	const sugarUrl = page.url();
	await page.goto('/inventory');
	await page.getByRole('button', { name: 'Scan' }).click();
	await expect(page).toHaveURL(sugarUrl, { timeout: 20_000 });
	await expect(page.getByRole('heading', { level: 1, name: 'Sugar' })).toBeVisible();
});

test("Inventory Scan of an archived item's code opens Add item filled in", async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await signIn(page, 'Owner', 'correct horse');
	await openItem(page, 'Sugar');
	const sugarUrl = page.url();
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await page.getByText('⋯').click();
	await page.getByText('Archive item').click();
	await page.getByRole('button', { name: 'Confirm' }).click();
	await expect(page.getByText('Archived', { exact: true })).toBeVisible();
	try {
		await page.goto('/inventory');
		await page.getByRole('button', { name: 'Scan' }).click();
		await expect(page).toHaveURL(/\/inventory\/new\?barcode=/, { timeout: 20_000 });
		await expect(page.getByLabel('Barcode')).toHaveValue('4006381333931');
		await expect(page.locator('details.package')).toHaveAttribute('open', '');
	} finally {
		await page.goto(sugarUrl);
		await page.getByRole('link', { name: 'Edit', exact: true }).click();
		await page.getByText('⋯').click();
		await page.getByText('Restore item').click();
		await page.getByRole('button', { name: 'Confirm' }).click();
		await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
		await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
	}
});

test('Inventory Scan of a code the server rejects shows only the bad-barcode message', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await page.route('**/inventory/barcode?*', (route) =>
		route.fulfill({ json: { code: null, known: null, name: null } })
	);
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory');
	await page.getByRole('button', { name: 'Scan' }).click();
	await expect(page.getByText("That barcode didn't read right - try again")).toHaveCount(1, {
		timeout: 20_000
	});
	await expect(page.getByText('Checking')).toHaveCount(0);
	await expect(page).toHaveURL(/\/inventory$/);
});

test('scanning in a count jumps to the item', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/count');
	await page.getByLabel(/^Sugar Expected/).fill('8');
	const scan = page.getByLabel('Scan or type a barcode');
	await scan.fill('036000291452');
	await scan.press('Enter');
	await expect(page.getByLabel(/^Flour, all-purpose/)).toBeFocused();
	await expect(page.getByLabel(/^Sugar Expected/)).toHaveValue('8');

	await page.goto('/inventory/count?kind=packaging');
	await page.getByLabel('Scan or type a barcode').fill('036000291452');
	await page.getByLabel('Scan or type a barcode').press('Enter');
	await expect(page.getByText('Flour, all-purpose is on the All tab')).toBeVisible();
});

const items = itemsSection;
const bought = (page: Page, n = 0) => itemRows(page).nth(n).locator('td').nth(1);
const chosen = (select: ReturnType<Page['locator']>) => select.locator('option:checked');

test('scanning builds an itemized expense and remembers a new barcode', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('20.00');
	await page.getByLabel('Paid to').fill('Scan Mart');

	const scan = page.getByLabel('Scan or type a barcode');
	const status = items(page).getByRole('status');
	// The EAN-13 form of the UPC-A that was attached to Flour's 5 lb package.
	await scan.fill('0036000291452');
	await scan.press('Enter');
	await expect(status).toHaveText('Added Flour, all-purpose, 5 lb');
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first().getByRole('button')).toHaveText('Flour, all-purpose');
	await expect(scan).toHaveValue('');

	await scan.fill('036000291452');
	await scan.press('Enter');
	await expect(status).toHaveText('Flour, all-purpose - now 2');
	await expect(itemRows(page)).toHaveCount(1);
	await expect(bought(page)).toHaveText('2 × 5 lb');

	// An unknown code gets a row that needs a look, and its sheet asks which item.
	await scan.fill('96385074');
	await scan.press('Enter');
	await expect(status).toHaveText('New barcode - which item, and what size package?');
	await expect(itemRows(page)).toHaveCount(2);
	await expect(itemRows(page).nth(1)).toContainText('New item');
	const sheet = lineSheet(page);
	await expect(
		sheet.getByText('New barcode 96385074 - which item, and what size package?')
	).toBeVisible();
	await expect(sheet.getByLabel('Item')).toBeFocused();

	// Flour has one size, so choosing the item picks 5 lb and merges into the first line.
	await sheet.getByLabel('Item').selectOption({ label: 'Flour, all-purpose' });
	await expect(itemRows(page)).toHaveCount(1);
	await expect(chosen(sheet.getByLabel('Package'))).toHaveText('5 lb');
	await expect(sheet.getByLabel('How many')).toHaveValue('3');

	await sheet.getByLabel('Price each').fill('4.00');
	await sheetDone(page);
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	// The new code is remembered on the package, and the price comes from this store.
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Scan Mart');
	await scan.fill('96385074');
	await scan.press('Enter');
	await expect(status).toHaveText('Added Flour, all-purpose, 5 lb');
	await expect(itemRows(page)).toHaveCount(1);
	await itemRows(page).first().getByRole('button').click();
	await expect(chosen(sheet.getByLabel('Item'))).toHaveText('Flour, all-purpose');
	await expect(chosen(sheet.getByLabel('Package'))).toHaveText('5 lb');
	await expect(sheet.getByLabel('Price each')).toHaveValue('4.00');
});

test('the Scan button beside the add row opens the camera', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'The fake camera is a Chromium flag');
	await watchStreams(page);
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await items(page).getByRole('button', { name: '📷 Scan' }).click();

	// The fake camera keeps showing Sugar's 10 lb barcode.
	await expect(items(page).getByRole('status')).toHaveText('Added Sugar, 10 lb', {
		timeout: 20_000
	});
	// Held in view, the same code is counted once, not once per frame.
	await page.waitForTimeout(3000);
	await page.getByRole('button', { name: 'Done' }).click();
	await expect(itemRows(page)).toHaveCount(1);
	await expect(bought(page)).toHaveText('1 × 10 lb');

	// Reopened on the same code, still in view: it is not counted again.
	await items(page).getByRole('button', { name: 'Scan', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
	await page.waitForTimeout(4000);
	await expect(page.getByText('Point the camera at a barcode')).toBeVisible();
	await expect(bought(page)).toHaveText('1 × 10 lb');

	// A typed code is always a deliberate scan, so it still counts.
	await page.getByRole('button', { name: 'Done' }).click();
	const scan = page.getByLabel('Scan or type a barcode');
	await scan.fill('4006381333931');
	await scan.press('Enter');
	await expect(items(page).getByRole('status')).toHaveText('Sugar - now 2');

	// Leaving the page with the camera open turns it off.
	await items(page).getByRole('button', { name: 'Scan', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
	// The camera panel covers the page, so the nav link is clicked directly.
	await page
		.getByRole('link', { name: 'Inventory', exact: true })
		.first()
		.evaluate((a) => {
			(a as HTMLAnchorElement).click();
		});
	await expect(page).toHaveURL(/\/inventory$/);
	const states = await trackStates(page);
	expect(states.length).toBeGreaterThanOrEqual(2);
	expect(states.every((s) => s === 'ended')).toBe(true);
});

test('scanning a package that lost its size asks for it', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill('Orange blossom water');
	await page.getByLabel('Measured by').selectOption('volume');
	await page.locator('select[name="displayUnit"]').selectOption('cup');
	await page.getByLabel(/^On hand now/).fill('1');
	await page.getByLabel(/^Cost per/).fill('3');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);

	const addForm = await addPackageForm(page);
	await addForm.getByLabel('Size').fill('1');
	await addForm.getByLabel('Barcode (optional)').fill('012345678905');
	await addForm.getByRole('button', { name: 'Add package' }).click();
	await expect(page.getByText('Barcode 012345678905')).toBeVisible();

	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	await page
		.getByRole('dialog', { name: 'Measure Orange blossom water by weight?' })
		.getByRole('button', { name: 'Switch anyway' })
		.click();
	await expect(page.getByText('Size needed').first()).toBeVisible();

	await page.goto('/expenses/new');

	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Scan Mart');
	const scan = page.getByLabel('Scan or type a barcode');
	await scan.fill('012345678905');
	await scan.press('Enter');
	const row = itemRows(page).first();
	await expect(row.getByText('Size needed')).toBeVisible();

	await row.getByRole('button').click();
	const sheet = lineSheet(page);
	await expect(sheet.getByText('Size needed')).toBeVisible();
	await sheet.getByLabel('Price each').fill('6.00');
	await sheetDone(page);
	await page.getByRole('button', { name: 'Save expense' }).click();
	// The refused save opens the row's sheet with its error.
	await expect(sheet.getByRole('alert')).toHaveText("Enter this package's size");

	await sheet.getByLabel('Size', { exact: true }).fill('500');
	await sheet.getByLabel('Unit').selectOption('g');
	await sheetDone(page);
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Orange blossom water' }).click();
	await openPackages(page);
	await expect(page.getByText('Size needed')).toHaveCount(0);
	await expect(page.getByText('500 g').first()).toBeVisible();
});

test('a barcode typed into the add row lands on its row, like a scan', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Scan Mart');
	const add = addRow(page);

	// A wedge scanner types the digits, then Enter. A barcode is never offered as a new item.
	await add.fill('036000291452');
	await expect(page.getByRole('option', { name: /^New item/ })).toHaveCount(0);
	await add.press('Enter');
	await expect(add).toHaveValue('');
	await expect(itemsSection(page)).toContainText('Added Flour, all-purpose, 5 lb');
	await expect(lineSheet(page)).toHaveCount(0);
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first().getByRole('button')).toHaveText('Flour, all-purpose');
	await expect(bought(page)).toHaveText('1 × 5 lb');

	await add.fill('036000291452');
	await add.press('Enter');
	await expect(itemsSection(page)).toContainText('Flour, all-purpose - now 2');
	await expect(itemRows(page)).toHaveCount(1);
	await expect(bought(page)).toHaveText('2 × 5 lb');

	// A misread code is refused and adds nothing.
	await add.fill('036000291453');
	await add.press('Enter');
	await expect(itemsSection(page)).toContainText("That barcode didn't read right - try again");
	await expect(itemRows(page)).toHaveCount(1);

	// An unknown code gets a row, and its sheet asks which item, as a scan does.
	await add.fill('5901234123457');
	await add.press('Enter');
	await expect(itemRows(page)).toHaveCount(2);
	await expect(itemRows(page).nth(1)).toContainText('New item');
	const sheet = lineSheet(page);
	await expect(
		sheet.getByText('New barcode 5901234123457 - which item, and what size package?')
	).toBeVisible();
	await expect(sheet.getByLabel('Item')).toBeFocused();
	await sheetDone(page);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/$/);
});
