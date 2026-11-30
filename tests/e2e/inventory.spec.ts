import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('import the cost list, track stock, count, shopping list', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');

	// 1. Import
	await expect(page.getByRole('heading', { name: 'Get started' })).toBeVisible();
	await page.getByRole('link', { name: 'Import your cost list' }).click();
	await expect(page).toHaveURL(/\/inventory\/import$/);
	await page
		.getByLabel('CSV file')
		.setInputFiles(path.join(import.meta.dirname, 'fixtures', 'cost-list.csv'));
	await page.getByRole('button', { name: 'Preview' }).click();
	await expect(page.locator('.badge.new')).toHaveCount(3);
	await expect(page.locator('.badge.error')).toHaveCount(1);
	await expect(page.getByRole('row', { name: /Sugar/ })).toContainText('4 lb');
	await page.getByRole('button', { name: /^Import 3 items/ }).click();
	await expect(page).toHaveURL(/\/inventory\?imported=/);
	await expect(page.getByRole('status')).toContainText('Imported: 3 new, 0 updated');
	await expect(page.locator('ul.items > li')).toHaveCount(3);
	await expect(page.locator('ul.items > li', { hasText: 'Sugar' })).toContainText('$0.80 / lb');

	// 2. Sugar: minimum, then stock
	await page.getByRole('link', { name: 'Sugar' }).click();
	await page.getByLabel(/^Minimum to keep/).fill('4');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Minimum: 4 lb')).toBeVisible();
	await expect(page.getByLabel(/^Minimum to keep/)).toHaveValue('4');
	await expect(page.getByLabel('Name')).toHaveValue('Sugar');

	await page.getByLabel('Quantity').fill('2');
	const stockForm = page.locator('form[action="?/opening"]');
	await stockForm.locator('select[name="unit"]').selectOption('oz');
	await expect(stockForm.getByLabel('Cost per oz')).toBeVisible();
	await stockForm.locator('select[name="unit"]').selectOption('lb');
	await stockForm.getByLabel('Cost per lb').fill('0.80');
	await page.getByRole('button', { name: 'Add stock' }).click();
	const summary = page.getByRole('region', { name: 'Summary' });
	await expect(summary).toContainText('2 lb');
	await expect(summary.getByText('Low')).toBeVisible();

	// 3. Home and shopping list
	await page.goto('/');
	const runningLow = page.getByRole('heading', { name: 'Running low' }).locator('..');
	await expect(runningLow).toContainText('Sugar');
	await expect(runningLow.getByRole('link', { name: 'Sugar' })).toHaveAttribute(
		'href',
		'/inventory/shopping'
	);
	await page.getByRole('link', { name: 'View shopping list' }).click();
	await expect(page).toHaveURL(/\/inventory\/shopping$/);
	await expect(page.getByText('Need 2 lb')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sugar' })).toHaveAttribute(
		'href',
		/^\/inventory\/[^/]+$/
	);
	await expect(page.getByText('Buy 1 × 4 lb')).toBeVisible();

	// 4. Count
	await page.goto('/inventory/count');
	await page.getByLabel(/Flour, all-purpose/).fill('8');
	await page.getByRole('button', { name: 'Save count' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toContainText(
		'Saved. 1 item adjusted.'
	);
	await page.goto('/inventory');
	await expect(page.locator('ul.items > li', { hasText: 'Flour, all-purpose' })).toContainText(
		'8 lb'
	);

	// 5. Eggs
	await page.getByRole('link', { name: 'Add item' }).click();
	await page.getByLabel('Name').fill('Eggs');
	await page.getByLabel('Measured by').selectOption('count');
	await page.getByLabel('Unit').selectOption('each');
	await page.getByLabel(/^Minimum to keep/).fill('24');
	await page.getByLabel(/^On hand now/).fill('12');
	await page.getByLabel(/^Cost per/).fill('0.25');
	await page.getByText('More options').click();
	await page.getByLabel('One weighs (g)').fill('50');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	const eggs = page.getByRole('region', { name: 'Summary' });
	await expect(eggs).toContainText('12 each');
	await expect(eggs.getByText('Low')).toBeVisible();

	// 6. Cup without a density
	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Flour, all-purpose' }).click();
	const opening = page.locator('form[action="?/opening"]');
	await opening.getByLabel('Quantity').fill('1');
	await opening.getByLabel('Cost per lb').fill('1');
	// The form hides units the item cannot convert to, so a cup choice can only
	// arrive from a stale page; add the option to exercise the server error.
	await opening.locator('select[name="unit"]').evaluate((el: HTMLSelectElement) => {
		el.add(new Option('cup', 'cup'));
		el.value = 'cup';
	});
	await opening.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByRole('alert').first()).toContainText('1 cup weighs');
});

async function addVolumeItem(page: Page, name: string, onHand: string, cost: string) {
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Measured by').selectOption('volume');
	await page.getByLabel('Unit').selectOption('cup');
	await page.getByLabel(/^On hand now/).fill(onHand);
	await page.getByLabel(/^Cost per/).fill(cost);
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
}

test('switch an item from volume to weight, converting its stock', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Rosewater', '2', '4');
	const summary = page.getByRole('region', { name: 'Summary' });
	await expect(summary).toContainText('2 cup');

	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Measure Rosewater by weight?' });
	await sheet.getByLabel(/^1 cup of Rosewater weighs/).fill('240');
	await expect(sheet).toContainText('Converts 2 cup on hand to 480 g');
	await sheet.getByRole('button', { name: 'Switch to weight' }).click();

	await expect(page.getByRole('status').filter({ hasText: 'is now measured' })).toContainText(
		'Rosewater is now measured by weight'
	);
	await expect(summary).toContainText('480 g');
	await expect(page.getByText('Recount this item')).toHaveCount(0);

	// The sheet is done and the edit form follows the new measure.
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(
		page.getByRole('group', { name: 'Measured by' }).getByRole('button', { name: 'Weight' })
	).toHaveAttribute('aria-pressed', 'true');
	await page.getByLabel(/^Minimum to keep \(g\)/).fill('100');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(summary).toContainText('Minimum: 100 g');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('switch without a weight, then recount', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Cardamom', '1', '3');

	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Measure Cardamom by weight?' });
	await expect(sheet).toContainText("Without a weight, the 1 cup on hand can't be converted");
	await sheet.getByRole('button', { name: 'Switch anyway' }).click();

	const summary = page.getByRole('region', { name: 'Summary' });
	await expect(page.getByRole('status').filter({ hasText: 'is now measured' })).toContainText(
		'Recount it when you can.'
	);
	await expect(summary.getByText('Recount this item')).toBeVisible();
	await expect(summary).toContainText('0 g');

	await page.goto('/inventory');
	await expect(page.locator('ul.items > li', { hasText: 'Cardamom' })).toContainText('Recount');

	await page.goto('/inventory/count');
	await page.getByLabel(/Cardamom/).fill('50');
	await page.getByRole('button', { name: 'Save count' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Cardamom' }).click();
	await expect(page.getByText('Recount this item')).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Summary' })).toContainText('50 g');
});
