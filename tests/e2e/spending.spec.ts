import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import {
	addNewItem,
	addOther,
	addRow,
	itemRows,
	lineSheet,
	pickInAddRow,
	sheetDone
} from './expense-lines';

test.describe.configure({ mode: 'serial' });

const fixture = (name: string) => path.join(import.meta.dirname, 'fixtures', name);

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/** The Total tile's figure on the expense page. */
const totalTile = (page: Page) => page.locator('.tile:has(.l:text-is("Total")) .v');

let costcoUrl = '';
// A few days back, so a correction keeping the original date is visible.
const costcoDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

test.beforeEach(async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
});

test('simple expense from Home', async ({ page }) => {
	// Earlier specs left sales this month, so Net is checked as a change of -$25.00.
	const netOf = async () =>
		Math.round(
			Number(
				(await page
					.locator('.box', { hasText: 'Net' })
					.first()
					.locator('.big')
					.textContent())!.replace(/[^0-9.-]/g, '')
			) * 100
		);
	const netBefore = await netOf();
	await page.getByRole('link', { name: 'Add expense' }).first().click();
	await expect(page).toHaveURL(/\/expenses\/new$/);
	await page.getByLabel('Amount').fill('25');
	await page.getByLabel('Category').selectOption({ label: 'Booth & event fees' });
	await page.getByLabel('Paid to').fill('Farmers market');
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('status')).toContainText('Saved.');
	await expect(totalTile(page)).toHaveText('$25.00');

	await page.goto('/');
	expect(await netOf()).toBe(netBefore - 2500);
});

test('itemized mixed trip with a receipt', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Date').fill(costcoDate);
	await page.getByLabel('Amount').fill('40.00');
	await page.getByLabel('Paid to').fill('Costco');
	await page.getByLabel('Paid to').blur();

	await addNewItem(page, 'Pecans', { size: '2', unit: 'lb', count: '1', price: '15.00' });
	await addOther(page, { description: 'Sheet pan', category: 'Equipment', amount: '12.00' });
	await page.getByLabel('Tax and discounts (+/-)').fill('-1.00');

	const summary = page.locator('dl.summary');
	await expect(summary.locator('dt', { hasText: /^Total$/ }).locator('+ dd')).toHaveText('$26.00');
	await expect(page.getByText('Personal')).toHaveCount(0);

	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('receipt.jpg'));
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	costcoUrl = new URL(page.url()).pathname;
	await expect(page.getByRole('status')).toContainText('Saved.');
	await expect(totalTile(page)).toHaveText('$26.00');

	const img = page.getByRole('img', { name: 'Paper receipt' });
	await expect(img).toBeVisible();
	await expect
		.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0)))
		.toBeGreaterThan(0);
	const width = await img.evaluate((el: HTMLImageElement) => el.naturalWidth);
	expect(width).toBeLessThanOrEqual(2000);

	await page.getByRole('link', { name: 'Pecans' }).click();
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('2 lb');
	await expect(page.getByRole('region', { name: 'Cost' })).toContainText('Costco');
});

test('amount paid is only a check when there are items', async ({ page }) => {
	// Other lines only, so the stock other specs count on is left alone.
	const addSupply = (n: number, amount: string) =>
		addOther(page, { description: `Supply ${n}`, category: 'Equipment', amount });
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Check store');
	await page.getByLabel('Amount paid').fill('8.00');
	await addSupply(2, '4.00');
	await addSupply(3, '6.00');
	await expect(page.getByText('Items come to $10.00. The receipt says $8.00.')).toBeVisible();
	await page.getByLabel('Amount paid').fill('10.00');
	await expect(page.getByText('Matches the receipt')).toBeVisible();
	await page.getByLabel('Amount paid').fill('8.00');
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	await page.goto('/expenses/new');

	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Check store');
	// Nothing priced yet: no check line at all.
	await expect(page.getByText('Matches the receipt')).toHaveCount(0);
	await expect(page.getByText(/Items come to/)).toHaveCount(0);
	await addSupply(2, '4.00');
	await expect(page.getByText(/The receipt says/)).toHaveCount(0);
	// A blank Amount paid is saved as the total, so it matches.
	await expect(page.getByText('Matches the receipt')).toBeVisible();
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
});

test('Enter in a line sheet is Done for the line, not Save for the expense', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Enter store');
	const sheet = await pickInAddRow(page, 'Enter nuts', 'New item "Enter nuts"');
	await sheet.getByLabel('Size', { exact: true }).fill('1');
	await sheet.getByRole('combobox', { name: /^Unit/ }).selectOption('lb');
	await sheet.getByLabel('How many').fill('1');
	await sheet.getByLabel('Price each').fill('3.00');
	await sheet.getByLabel('Price each').press('Enter');
	await expect(lineSheet(page)).toHaveCount(0);
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first()).toContainText('Enter nuts');
	await expect(page).toHaveURL(/\/expenses\/new$/);

	// An other line too: Enter in its Description closes the sheet without saving.
	await page.getByRole('button', { name: '+ Other line' }).click();
	await lineSheet(page).getByLabel('Description').fill('Enter tape');
	await lineSheet(page).getByLabel('Description').press('Enter');
	await expect(lineSheet(page)).toHaveCount(0);
	await expect(itemRows(page)).toHaveCount(2);
	await expect(page).toHaveURL(/\/expenses\/new$/);
});

test('the receipt preview can be replaced and removed', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount paid').fill('3.00');
	await page.getByLabel('Category').selectOption({ label: 'Other' });
	await page.getByLabel('Paid to').fill('Preview store');
	await expect(page.getByRole('img', { name: 'Receipt preview' })).toHaveCount(0);
	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('receipt.jpg'));
	const preview = page.getByRole('img', { name: 'Receipt preview' });
	await expect(preview).toBeVisible();
	await expect(page.getByRole('button', { name: 'Replace' })).toBeVisible();
	// Tapping the preview opens it full size.
	await preview.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('img')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);

	await page.getByRole('button', { name: 'Remove' }).click();
	await expect(preview).toHaveCount(0);
	expect(
		await page.getByLabel(/^Receipt photo/).evaluate((el: HTMLInputElement) => el.files!.length)
	).toBe(0);
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toHaveCount(0);
});

test('price pre-fill and duplicate package', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('50');
	await page.getByLabel('Paid to').fill('Costco');
	await page.getByLabel('Paid to').blur();
	let sheet = await pickInAddRow(page, 'Pecans');
	await expect(sheet.getByLabel('Price each')).toHaveValue('15.00');
	await expect(sheet.getByLabel('How many')).toHaveValue('1');
	await sheetDone(page);

	// The same package again is counted on the existing row.
	sheet = await pickInAddRow(page, 'Pecans');
	await expect(itemRows(page)).toHaveCount(1);
	await expect(sheet.getByLabel('How many')).toHaveCount(1);
	await expect(sheet.getByLabel('How many')).toHaveValue('2');
	await sheetDone(page);
	// Leave without saving.
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('items are rows: add by typing, edit in a sheet, remove', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Costco');
	await page.getByLabel('Paid to').blur();

	// The keyboard picks from the add row: arrows move, Enter picks.
	const add = addRow(page);
	await add.fill('pec');
	await expect(page.getByRole('option', { name: 'Pecans', exact: true })).toBeVisible();
	await add.press('ArrowDown');
	await expect(page.getByRole('option', { name: 'New item "pec"' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await add.press('ArrowUp');
	await add.press('Enter');
	const sheet = page.getByRole('dialog', { name: 'Pecans' });
	await expect(sheet).toBeVisible();
	await expect(add).toHaveValue('');
	// Its package and last price are filled in.
	await expect(sheet.getByLabel('Price each')).toHaveValue('15.00');
	await expect(sheet.getByText(/same as last time$/)).toBeVisible();
	await sheet.getByLabel('How many').fill('2');
	await sheet.getByLabel('Price each').fill('16.00');
	await expect(sheet.getByText(/^\$[\d.]+\/\w+, up from \$[\d.]+$/)).toBeVisible();
	await sheetDone(page);

	const row = itemRows(page).first();
	await expect(row).toContainText('Pecans');
	await expect(row).toContainText('2 × 2 lb');
	await expect(row).toContainText('$32.00');
	await expect(row.getByRole('img', { name: 'Price up from last time' })).toBeVisible();
	// Focus goes back to the row.
	await expect(row.getByRole('button')).toBeFocused();

	// Escape clears the add row.
	await add.fill('zz');
	await expect(page.getByRole('option', { name: 'New item "zz"' })).toBeVisible();
	await add.press('Escape');
	await expect(add).toHaveValue('');
	await expect(
		page.getByRole('listbox', { name: 'Matching items' }).getByRole('option')
	).toHaveCount(0);

	await addOther(page, { description: 'Sheet pan', category: 'Equipment', amount: '5.00' });
	await expect(itemRows(page).nth(1)).toContainText('Equipment');
	await expect(itemRows(page).nth(1)).toContainText('$5.00');

	// Tapping a row opens its sheet; Remove deletes the row.
	await row.getByRole('button').click();
	await lineSheet(page).getByRole('button', { name: 'Remove' }).click();
	await expect(lineSheet(page)).toHaveCount(0);
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first()).toContainText('Sheet pan');
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('a failed save brings the rows back and opens the bad one', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Paid to').fill('Hardware store');
	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('receipt.jpg'));
	await addOther(page, { description: 'Nails', category: 'Supplies', amount: '2.00' });
	let sheet = await pickInAddRow(page, 'Pecans');
	await sheet.getByLabel('Price each').fill('1.234');
	await sheetDone(page);
	await page.getByRole('button', { name: 'Save expense' }).click();

	sheet = page.getByRole('dialog', { name: 'Pecans' });
	await expect(sheet.getByRole('alert')).toContainText('like 4.99');
	await expect(sheet.getByLabel('Price each')).toHaveValue('1.234');
	await expect(itemRows(page)).toHaveCount(2);
	await expect(itemRows(page).nth(0)).toContainText('Nails');
	await expect(itemRows(page).nth(1)).toContainText('Check this line');
	// The photo stays chosen.
	await expect(page.getByRole('img', { name: 'Receipt preview' })).toBeVisible();
	expect(
		await page.getByLabel(/^Receipt photo/).evaluate((el: HTMLInputElement) => el.files!.length)
	).toBe(1);

	// Removing the bad row (so Pecans stock is left alone) lets it save.
	await sheet.getByRole('button', { name: 'Remove' }).click();
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(totalTile(page)).toHaveText('$2.00');
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toBeVisible();
});

test('a bad photo is refused and the form keeps its values', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('7.50');
	await page.getByLabel('Category').selectOption({ label: 'Other' });
	await page.getByLabel('Paid to').fill('Office store');
	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('not-a-photo.jpg'));
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page.getByRole('alert')).toContainText('Choose a photo (JPEG, PNG, WebP or HEIC)');
	await expect(page.getByLabel('Amount')).toHaveValue('7.50');
	await expect(page.getByLabel('Paid to')).toHaveValue('Office store');
});

test('a photo still over 10 MB after shrinking is refused before upload', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('7.50');
	await page.getByLabel('Category').selectOption({ label: 'Other' });
	await page.getByLabel('Paid to').fill('Office store');
	// Not decodable, so the browser cannot shrink it and it stays 11 MB.
	await page.getByLabel(/^Receipt photo/).setInputFiles({
		name: 'huge.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.alloc(11 * 1024 * 1024, 0x41)
	});
	const posts: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST') posts.push(r.url());
	});
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page.getByRole('alert')).toHaveText('Photo must be 10 MB or less');
	await expect(page.getByRole('button', { name: 'Save expense' })).toBeEnabled();
	expect(posts).toEqual([]);
	await expect(page).toHaveURL(/\/expenses\/new$/);
	await expect(page.getByLabel('Amount')).toHaveValue('7.50');
	await expect(page.getByLabel('Paid to')).toHaveValue('Office store');
});

test('a receipt of exactly 10 MB is saved and shown', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	// Dated long ago, so the totals the later tests read do not change.
	await page.getByLabel('Date').fill('2018-06-15');
	await page.getByLabel('Amount').fill('3.00');
	await page.getByLabel('Category').selectOption({ label: 'Other' });
	await page.getByLabel('Paid to').fill('Big Receipt Co');
	// Not decodable, so the browser sends it as it is: a JPEG header and 10 MB in all.
	const size = 10 * 1024 * 1024;
	const buffer = Buffer.alloc(size, 0x41);
	Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buffer);
	await page.getByLabel(/^Receipt photo/).setInputFiles({
		name: 'big.jpg',
		mimeType: 'image/jpeg',
		buffer
	});
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('status')).toContainText('Saved.');
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toBeAttached();
	const stored = await page.request.get(`${new URL(page.url()).pathname}/receipt`);
	expect(stored.status()).toBe(200);
	expect(stored.headers()['content-type']).toBe('image/jpeg');
	expect((await stored.body()).length).toBe(size);
});

test('a text file renamed to .jpg is refused with the photo message and nothing is saved', async ({
	page
}) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Date').fill('2018-06-16');
	await page.getByLabel('Amount').fill('3.00');
	await page.getByLabel('Category').selectOption({ label: 'Other' });
	await page.getByLabel('Paid to').fill('Fake Receipt Co');
	await page.getByLabel(/^Receipt photo/).setInputFiles({
		name: 'notes.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.from('Just some notes, not a photo.')
	});
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page.getByRole('alert')).toContainText('Choose a photo (JPEG, PNG, WebP or HEIC)');
	await expect(page).toHaveURL(/\/expenses\/new$/);
	await expect(page.getByLabel('Paid to')).toHaveValue('Fake Receipt Co');
	await page.goto('/expenses?p=day&d=2018-06-16');
	await expect(page.getByText('Fake Receipt Co')).toHaveCount(0);
});

test('an opened but unused stock line does not block saving', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Hardware store');
	// A line opened and closed with nothing typed leaves no row.
	await page.getByRole('button', { name: '+ Other line' }).click();
	await expect(lineSheet(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(lineSheet(page)).toHaveCount(0);
	await expect(itemRows(page)).toHaveCount(0);
	await addOther(page, { description: 'Tape', category: 'Supplies', amount: '6.00' });
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.locator('.lines tbody tr')).toHaveCount(1);
	await expect(page.locator('.lines tbody tr')).toContainText('Tape');
});

test('a line error stays with its line', async ({ page }) => {
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('10.00');
	await page.getByLabel('Paid to').fill('Hardware store');
	await addOther(page, { description: 'Tape', category: 'Supplies', amount: '4.999' });
	await addOther(page, { description: 'Glue', category: 'Supplies', amount: '3.00' });
	await page.getByRole('button', { name: 'Save expense' }).click();

	// The bad line's sheet opens with its error; the other row has no pill.
	const sheet = lineSheet(page);
	const badAmount = page.getByRole('alert').filter({ hasText: 'Enter an amount like 4.99' });
	await expect(sheet.getByRole('alert')).toHaveText('Enter an amount like 4.99');
	await expect(sheet.getByLabel('Description')).toHaveValue('Tape');
	await expect(badAmount).toHaveCount(1);
	await expect(itemRows(page).nth(0)).toContainText('Check this line');
	await expect(itemRows(page).nth(1)).not.toContainText('Check this line');
	await sheet.getByRole('button', { name: 'Remove' }).click();
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first()).toContainText('Glue');
	await expect(badAmount).toHaveCount(0);

	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(totalTile(page)).toHaveText('$3.00');
});

test('cancelling a correction leaves the expense alone', async ({ page }) => {
	expect(costcoUrl).toMatch(/^\/expenses\//);
	await page.goto(costcoUrl);
	await page.getByRole('link', { name: 'Correct', exact: true }).click();
	await expect(page).toHaveURL(/\/expenses\/new\?from=[^&]+&replace=1$/);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(new RegExp(`${costcoUrl}$`));
	await expect(page.getByText(/^Voided/)).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Correct', exact: true })).toBeVisible();
});

test('correcting an expense replaces it and keeps stock right', async ({ page }) => {
	await page.goto(costcoUrl);
	await page.getByRole('link', { name: 'Correct', exact: true }).click();

	await expect(page.getByText('Correcting the expense from')).toContainText(
		'at Costco. Saving replaces it.'
	);
	await expect(page.getByLabel('Paid to')).toHaveValue('Costco');
	await expect(page.getByLabel('Date')).toHaveValue(costcoDate);
	const amount = page.getByLabel('Amount paid', { exact: true });
	await expect(amount).toHaveValue('40.00');
	await expect(itemRows(page).nth(0)).toContainText('Pecans');
	await itemRows(page).nth(1).getByRole('button').click();
	await expect(lineSheet(page).getByLabel('Description')).toHaveValue('Sheet pan');
	await sheetDone(page);
	await expect(itemRows(page).nth(1).getByRole('button')).toBeFocused();

	await amount.fill('35.00');
	await page.getByLabel('Why is it being corrected?').fill('Wrong amount');
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	expect(new URL(page.url()).pathname).not.toBe(costcoUrl);
	await expect(page.locator('.tile', { hasText: 'Receipt total $35.00' })).toBeVisible();
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toBeVisible();

	await page.goto(costcoUrl);
	await expect(page.getByText('Voided: Wrong amount')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Correct', exact: true })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Copy to a new expense' })).toBeVisible();

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Pecans' }).click();
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('2 lb');
});

test('expenses screen: period, trends, search and category filter', async ({ page }) => {
	await page.goto('/expenses');
	await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();

	// A range across the last ten days holds every expense the earlier tests made, whatever day
	// of the month or year it is (a Year would miss costcoDate on Jan 1-3).
	const day = (back: number) =>
		new Date(Date.now() - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
	await page.goto(`/expenses?p=range&from=${day(10)}&to=${day(-1)}`);
	await expect(page).toHaveURL(/p=range/);
	const tile = page.locator('.tile');
	await expect(tile).toContainText('Expenses');
	await expect(tile).toContainText(/\$\d/);
	await expect(tile).toContainText(/\d+ expenses?/);

	const rows = page.locator('a.row');
	await expect(rows.filter({ hasText: 'Farmers market' })).toHaveCount(1);
	await expect(rows.filter({ hasText: 'Costco' }).first()).toBeVisible();

	// Tapping a category bar keeps only that category's rows.
	await page
		.getByRole('link', { name: /Booth & event fees/ })
		.first()
		.click();
	await expect(page).toHaveURL(/cat=/);
	await expect(rows.filter({ hasText: 'Farmers market' })).toHaveCount(1);
	await expect(rows.filter({ hasText: 'Costco' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Clear' }).click();
	await expect(rows.filter({ hasText: 'Costco' }).first()).toBeVisible();

	// Search by payee, then clear.
	await page.getByLabel('Search').fill('farmers');
	await page.getByLabel('Search').press('Enter');
	await expect(page).toHaveURL(/q=farmers/);
	await expect(rows.filter({ hasText: 'Farmers market' })).toHaveCount(1);
	await expect(rows.filter({ hasText: 'Costco' })).toHaveCount(0);
	await page.getByLabel('Search').fill('zzzz');
	await page.getByLabel('Search').press('Enter');
	await expect(page.getByText('No expenses match')).toBeVisible();
	await page.getByRole('link', { name: 'Clear' }).click();
	await expect(rows.filter({ hasText: 'Costco' }).first()).toBeVisible();
});

test('expenses screen: price watch shows the biggest rises, all of them in a sheet', async ({
	page
}) => {
	const N = 6;
	const names = Array.from({ length: N }, (_, i) => `Rise Item ${i + 1}`);
	// Two trips in a far-past month, so the shared DB's other spending never mixes in.
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Date').fill('2020-03-05');
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Rise Mart');
	await page.getByLabel('Paid to').blur();
	for (let i = 0; i < N; i++)
		await addNewItem(page, names[i], { size: '1', unit: 'lb', count: '1', price: '1.00' });
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	// A month later each costs 10% more per step: item n is up 10n%.
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Date').fill('2020-04-05');
	await page.getByLabel('Amount').fill('8.10');
	await page.getByLabel('Paid to').fill('Rise Mart');
	await page.getByLabel('Paid to').blur();
	for (let i = 0; i < N; i++) {
		const sheet = await pickInAddRow(page, names[i]);
		await sheet.getByLabel('Price each').fill((1 + (i + 1) / 10).toFixed(2));
		await sheetDone(page);
	}
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	await page.goto('/expenses?p=month&d=2020-04-01');
	const card = page.locator('section.card', { hasText: 'Price watch' });
	const shown = card.locator('ul.rises li');
	await expect(shown).toHaveCount(5);
	await expect(shown.first()).toContainText('Rise Item 6');
	await expect(shown.first()).toContainText('Rise Mart');
	await expect(shown.first()).toContainText('$1.60/lb was $1.00 ▲ 60%');
	await expect(shown.last()).toContainText('Rise Item 2');
	await expect(card).not.toContainText('Rise Item 1');

	await card.getByRole('button', { name: 'All items →' }).click();
	const sheet = page.getByRole('dialog', { name: 'Price watch' });
	await expect(sheet.locator('ul.rises li')).toHaveCount(N);
	await expect(sheet.locator('ul.rises li').last()).toContainText('$1.10/lb was $1.00 ▲ 10%');
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);

	// A day with no purchases has no rises.
	await page.goto('/expenses?p=day&d=2019-01-01');
	await expect(
		page.locator('section.card', { hasText: 'Price watch' }).getByText('No price rises this period')
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'All items →' })).toHaveCount(0);
});

test('expense page: tiles, lines, receipt, and void from a sheet', async ({ page }) => {
	// Items $10.00 but only $8.00 paid: the Total is the items, the receipt total sits under it.
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('8.00');
	await page.getByLabel('Paid to').fill('Page store');
	await page.getByLabel('Paid to').blur();
	await addOther(page, { description: 'Ribbon', category: 'Supplies', amount: '10.00' });
	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('receipt.jpg'));
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	await expect(page.getByRole('heading', { level: 1, name: 'Page store' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Add another' })).toBeVisible();
	await expect(totalTile(page)).toHaveText('$10.00');
	await expect(page.locator('.tile', { hasText: 'Receipt total $8.00' })).toBeVisible();
	await expect(page.locator('.tile:has(.l:text-is("Items")) .v')).toHaveText('1');
	await expect(page.locator('.tile:has(.l:text-is("For"))')).toHaveCount(0);
	await expect(page.locator('.lines tbody tr')).toHaveCount(1);
	await expect(page.locator('.lines tbody tr')).toContainText('Ribbon');
	await expect(page.getByText('Personal')).toHaveCount(0);

	// The receipt opens full size in a sheet.
	await page.getByRole('button', { name: 'Paper receipt' }).click();
	const receipt = page.getByRole('dialog', { name: 'Receipt' });
	await expect(receipt.getByRole('img', { name: 'Paper receipt' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(receipt).toHaveCount(0);

	// A blank reason shows its error inside the sheet.
	await page.getByRole('button', { name: 'Void', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Void this expense?' });
	await sheet.getByRole('button', { name: 'Void expense' }).click();
	await expect(sheet.getByRole('alert')).toBeVisible();
	await sheet.getByLabel('Why is it being voided?').fill('Entered twice');
	await sheet.getByRole('button', { name: 'Void expense' }).click();
	await expect(page.getByText('Voided: Entered twice')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Copy to a new expense' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Void', exact: true })).toHaveCount(0);
});
