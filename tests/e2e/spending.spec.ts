import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

test.describe.configure({ mode: 'serial' });

const fixture = (name: string) => path.join(import.meta.dirname, 'fixtures', name);

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const itemSelect = (page: Page, n = 0) =>
	page.getByRole('combobox', { name: 'Item', exact: true }).nth(n);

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
	await expect(page.locator('dt', { hasText: /^Total$/ }).locator('+ dd')).toHaveText('$25.00');

	await page.goto('/');
	expect(await netOf()).toBe(netBefore - 2500);
});

test('itemized mixed trip with a receipt', async ({ page }) => {
	await page.goto('/expenses/new');
	await page.getByLabel('Date').fill(costcoDate);
	await page.getByLabel('Amount').fill('40.00');
	await page.getByLabel('Paid to').fill('Costco');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();

	await itemSelect(page).selectOption({ label: 'New item...' });
	await page.getByLabel('New item name').fill('Pecans');
	await page.getByLabel('Kind').selectOption({ label: 'Ingredient' });
	await page.getByLabel('Size', { exact: true }).fill('2');
	await page.getByRole('combobox', { name: /^Unit/ }).selectOption('lb');
	await page.getByLabel('How many').fill('1');
	await page.getByLabel('Price each').fill('15.00');

	await page.getByRole('button', { name: 'Add other' }).click();
	const other = page.locator('fieldset', { hasText: 'Other 2' });
	await other.getByLabel('Description').fill('Sheet pan');
	await other.getByLabel('Category').selectOption({ label: 'Equipment' });
	await other.getByLabel('Amount').fill('12.00');
	await page.getByLabel('Tax and discounts (+/-)').fill('-1.00');

	const summary = page.locator('dl.summary');
	await expect(summary.locator('dt', { hasText: /^Total$/ }).locator('+ dd')).toHaveText('$26.00');
	await expect(page.getByText('Personal')).toHaveCount(0);

	await page.getByLabel(/^Receipt photo/).setInputFiles(fixture('receipt.jpg'));
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	costcoUrl = new URL(page.url()).pathname;
	await expect(page.getByRole('status')).toContainText('Saved.');
	await expect(page.locator('dt', { hasText: /^Total$/ }).locator('+ dd')).toHaveText('$26.00');

	const img = page.getByRole('img', { name: 'Paper receipt' });
	await expect(img).toBeVisible();
	await expect
		.poll(() => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0)))
		.toBeGreaterThan(0);
	const width = await img.evaluate((el: HTMLImageElement) => el.naturalWidth);
	expect(width).toBeLessThanOrEqual(2000);

	await page.getByRole('link', { name: 'Pecans' }).click();
	await expect(page.getByText('On hand:')).toContainText('2 lb');
	await expect(page.locator('details', { hasText: 'Purchases in the average' })).toContainText(
		'Costco'
	);
});

test('amount paid is only a check when there are items', async ({ page }) => {
	// Other lines only, so the stock other specs count on is left alone.
	const addOther = async (n: number, amount: string) => {
		await page.getByRole('button', { name: 'Add other' }).click();
		const other = page.locator('fieldset', { hasText: `Other ${n}` });
		await other.getByLabel('Description').fill(`Supply ${n}`);
		await other.getByLabel('Category').selectOption({ label: 'Equipment' });
		await other.getByLabel('Amount').fill(amount);
	};
	await page.goto('/expenses/new');
	await page.getByLabel('Paid to').fill('Check store');
	await page.getByLabel('Amount paid').fill('8.00');
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await addOther(2, '4.00');
	await addOther(3, '6.00');
	await expect(page.getByText('Items come to $10.00. The receipt says $8.00.')).toBeVisible();
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	await page.goto('/expenses/new');
	await page.getByLabel('Paid to').fill('Check store');
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await addOther(2, '4.00');
	await expect(page.getByText(/The receipt says/)).toHaveCount(0);
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
});

test('the receipt preview can be replaced and removed', async ({ page }) => {
	await page.goto('/expenses/new');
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
	await page.getByLabel('Amount').fill('50');
	await page.getByLabel('Paid to').fill('Costco');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await itemSelect(page).selectOption({ label: 'Pecans' });
	await expect(page.getByLabel('Price each')).toHaveValue('15.00');
	await expect(page.getByLabel('How many')).toHaveValue('1');

	await page.getByRole('button', { name: 'Add stock item' }).click();
	await itemSelect(page, 1).selectOption({ label: 'Pecans' });
	await expect(page.getByLabel('How many')).toHaveCount(1);
	await expect(page.getByLabel('How many')).toHaveValue('2');
	// Leave without saving.
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('a bad photo is refused and the form keeps its values', async ({ page }) => {
	await page.goto('/expenses/new');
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

test('an opened but unused stock line does not block saving', async ({ page }) => {
	await page.goto('/expenses/new');
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Hardware store');
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await page.getByRole('button', { name: 'Add other' }).click();
	const other = page.locator('fieldset', { hasText: 'Other 2' });
	await other.getByLabel('Description').fill('Tape');
	await other.getByLabel('Category').selectOption({ label: 'Supplies' });
	await other.getByLabel('Amount').fill('6.00');
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.locator('.lines li')).toHaveCount(1);
	await expect(page.locator('.lines li')).toContainText('Tape');
});

test('a line error stays with its line', async ({ page }) => {
	await page.goto('/expenses/new');
	await page.getByLabel('Amount').fill('10.00');
	await page.getByLabel('Paid to').fill('Hardware store');
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await page.getByRole('button', { name: 'Add other' }).click();
	await page.getByRole('button', { name: 'Add other' }).click();
	const lines = page.locator('fieldset');
	await lines.nth(1).getByLabel('Description').fill('Tape');
	await lines.nth(1).getByLabel('Category').selectOption({ label: 'Supplies' });
	await lines.nth(1).getByLabel('Amount').fill('4.999');
	await lines.nth(2).getByLabel('Description').fill('Glue');
	await lines.nth(2).getByLabel('Category').selectOption({ label: 'Supplies' });
	await lines.nth(2).getByLabel('Amount').fill('3.00');
	await page.getByRole('button', { name: 'Save expense' }).click();

	const badAmount = page.getByRole('alert').filter({ hasText: 'Enter an amount like 4.99' });
	await expect(lines.nth(1).getByRole('alert')).toHaveText('Enter an amount like 4.99');
	await expect(badAmount).toHaveCount(1);
	await lines.nth(1).getByRole('button', { name: 'Remove' }).click();
	await expect(lines.nth(1).getByLabel('Description')).toHaveValue('Glue');
	await expect(badAmount).toHaveCount(0);

	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.locator('dt', { hasText: /^Total$/ }).locator('+ dd')).toHaveText('$3.00');
});

test('cancelling a correction leaves the expense alone', async ({ page }) => {
	expect(costcoUrl).toMatch(/^\/expenses\//);
	await page.goto(costcoUrl);
	await page.getByRole('link', { name: 'Correct this expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/new\?from=[^&]+&replace=1$/);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(new RegExp(`${costcoUrl}$`));
	await expect(page.getByText(/^Voided/)).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Correct this expense' })).toBeVisible();
});

test('correcting an expense replaces it and keeps stock right', async ({ page }) => {
	await page.goto(costcoUrl);
	await page.getByRole('link', { name: 'Correct this expense' }).click();

	await expect(page.getByText('Correcting the expense from')).toContainText(
		'at Costco. Saving replaces it.'
	);
	await expect(page.getByLabel('Paid to')).toHaveValue('Costco');
	await expect(page.getByLabel('Date')).toHaveValue(costcoDate);
	const amount = page.getByLabel('Amount paid', { exact: true });
	await expect(amount).toHaveValue('40.00');
	await expect(itemSelect(page).locator('option:checked')).toHaveText('Pecans');
	await expect(page.getByLabel('Description')).toHaveValue('Sheet pan');

	await amount.fill('35.00');
	await page.getByLabel('Why is it being corrected?').fill('Wrong amount');
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	expect(new URL(page.url()).pathname).not.toBe(costcoUrl);
	await expect(page.locator('dt', { hasText: 'Paid' }).locator('+ dd')).toHaveText('$35.00');
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toBeVisible();

	await page.goto(costcoUrl);
	await expect(page.getByText('Voided: Wrong amount')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Correct this expense' })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Copy to a new expense' })).toBeVisible();

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Pecans' }).click();
	await expect(page.getByText('On hand:')).toContainText('2 lb');
});

test('expenses screen: period, trends, search and category filter', async ({ page }) => {
	await page.goto('/expenses');
	await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();

	// Year holds every expense the earlier tests made, whatever day of the month it is.
	await page.locator('summary', { hasText: 'More' }).click();
	await page.getByRole('link', { name: 'Year', exact: true }).click();
	await expect(page).toHaveURL(/p=year/);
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
	await page.getByLabel('Date').fill('2020-03-05');
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Rise Mart');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	for (let i = 0; i < N; i++) {
		if (i > 0) await page.getByRole('button', { name: 'Add stock item' }).click();
		await itemSelect(page, i).selectOption({ label: 'New item...' });
		await page.getByLabel('New item name').nth(i).fill(names[i]);
		await page.getByLabel('Kind').nth(i).selectOption({ label: 'Ingredient' });
		await page.getByLabel('Size', { exact: true }).nth(i).fill('1');
		await page.getByRole('combobox', { name: /^Unit/ }).nth(i).selectOption('lb');
		await page.getByLabel('How many').nth(i).fill('1');
		await page.getByLabel('Price each').nth(i).fill('1.00');
	}
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);

	// A month later each costs 10% more per step: item n is up 10n%.
	await page.goto('/expenses/new');
	await page.getByLabel('Date').fill('2020-04-05');
	await page.getByLabel('Amount').fill('8.10');
	await page.getByLabel('Paid to').fill('Rise Mart');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	for (let i = 0; i < N; i++) {
		if (i > 0) await page.getByRole('button', { name: 'Add stock item' }).click();
		await itemSelect(page, i).selectOption({ label: names[i] });
		await page
			.getByLabel('Price each')
			.nth(i)
			.fill((1 + (i + 1) / 10).toFixed(2));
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
