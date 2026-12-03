import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { itemRows, addRow } from './expense-lines';

test.describe.configure({ mode: 'serial' });

async function openEdit(page: Page) {
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+\/edit$/);
}

const itemTabs = (page: Page) => page.getByRole('navigation', { name: 'Item' });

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
	await openEdit(page);
	await page.getByLabel(/^Minimum to keep/).fill('4');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('group', { name: 'Minimum' })).toContainText('4 lb');
	await openEdit(page);
	await expect(page.getByLabel(/^Minimum to keep/)).toHaveValue('4');
	await expect(page.getByLabel('Name')).toHaveValue('Sugar');
	await page.getByRole('link', { name: /^← Sugar/ }).click();

	await page.getByRole('link', { name: '+ Add stock' }).click();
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
	await page.locator('select[name="displayUnit"]').selectOption('each');
	await page.getByLabel(/^Minimum to keep/).fill('24');
	await page.getByLabel(/^On hand now/).fill('12');
	await page.getByLabel(/^Cost per/).fill('0.25');
	await page.getByText('Conversions', { exact: true }).click();
	await page.getByLabel('One weighs (g)').fill('50');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	const eggs = page.getByRole('region', { name: 'Summary' });
	await expect(eggs).toContainText('12 each');
	await expect(eggs.getByText('Low')).toBeVisible();

	// 6. Cup without a density
	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Flour, all-purpose' }).click();
	await page.getByRole('link', { name: '+ Add stock' }).click();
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
	await page.locator('select[name="displayUnit"]').selectOption('cup');
	await page.getByLabel(/^On hand now/).fill(onHand);
	await page.getByLabel(/^Cost per/).fill(cost);
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('switch an item from volume to weight, converting its stock', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Rosewater', '2', '4');
	const summary = page.getByRole('region', { name: 'Summary' });
	await expect(summary).toContainText('2 cup');

	await openEdit(page);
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
	await openEdit(page);
	await expect(
		page.getByRole('group', { name: 'Measured by' }).getByRole('button', { name: 'Weight' })
	).toHaveAttribute('aria-pressed', 'true');
	await page.getByLabel(/^Minimum to keep \(g\)/).fill('100');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(summary.getByRole('group', { name: 'Minimum' })).toContainText('100 g');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('switch without a weight, then recount', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Cardamom', '1', '3');

	await openEdit(page);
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

test('edit page saves details and returns to the item', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Saffron', '1', '9');
	await openEdit(page);
	const itemUrl = new URL(page.url()).pathname.replace(/\/edit$/, '');
	await page.getByLabel('Name', { exact: true }).fill('Saffron threads');
	await page.getByLabel(/^Minimum to keep/).fill('2');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL((u) => u.pathname === itemUrl && u.search === '');
	await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toContainText('Saved');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('Saffron threads');
});

test('edit page switches measure through the sheet', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Vanilla paste', '2', '4');
	await openEdit(page);
	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Measure Vanilla paste by weight?' });
	await sheet.getByLabel(/^1 cup of Vanilla paste weighs/).fill('250');
	await expect(sheet).toContainText('Converts 2 cup on hand to 500 g');
	await sheet.getByRole('button', { name: 'Switch to weight' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByRole('status').filter({ hasText: 'is now measured' })).toContainText(
		'Vanilla paste is now measured by weight'
	);
	await expect(page.getByRole('region', { name: 'Summary' })).toContainText('500 g');
	await openEdit(page);
	await expect(
		page.getByRole('group', { name: 'Measured by' }).getByRole('button', { name: 'Weight' })
	).toHaveAttribute('aria-pressed', 'true');
});

test('edit page archives and restores an item', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Tahini', '1', '5');
	await openEdit(page);
	await page.getByText('⋯').click();
	await page.getByText('Archive item').click();
	await page.getByRole('button', { name: 'Confirm' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByText('Archived', { exact: true })).toBeVisible();
	await openEdit(page);
	await page.getByText('⋯').click();
	await page.getByText('Restore item').click();
	await page.getByRole('button', { name: 'Confirm' }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByText('Archived', { exact: true })).toHaveCount(0);
});

test('edit page keeps typed values on an error', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Molasses', '1', '5');
	await openEdit(page);
	await page.getByLabel('Name', { exact: true }).fill('Dark molasses');
	await page.getByLabel('1 cup weighs (g)').fill('-5');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('alert').first()).toContainText('Must be greater than 0');
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Dark molasses');
});

test('tapping anywhere on an inventory tile opens the item', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory');
	const tile = page.locator('ul.items > li').first();
	const name = (await tile.locator('a.name').textContent())!.trim();
	// Away from the name: low on the tile, where On hand, Minimum and Cost sit.
	const box = (await tile.boundingBox())!;
	await tile.click({ position: { x: box.width - 12, y: box.height - 12 } });
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
});

test('add item shows its cards', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new');
	for (const name of ['Item', 'Stock', 'Conversions']) {
		await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
	}
	const kind = page.getByRole('radiogroup', { name: 'Kind' });
	await expect(kind.getByRole('radio', { name: 'Ingredient' })).toBeChecked();
	await expect(page.getByRole('link', { name: 'Cancel', exact: true })).toHaveAttribute(
		'href',
		'/inventory'
	);
});

// The brief's 0 71012 01020 5 fails the UPC check digit, so the tests use ...02.
const NEW_CODE = '0 71012 01020 2';

test('add item keeps Conversions folded after an error elsewhere', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new');
	// A typed category and a bad minimum: the post fails, but nothing in Conversions was touched.
	await page.getByLabel('Name', { exact: true }).fill('Fold check flour');
	await page.getByLabel('Category').fill('Baking');
	await page.locator('input[name="minimum"]').fill('lots');
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page.getByRole('alert').first()).toBeVisible();
	await expect(page.getByLabel('1 cup weighs (g)')).toBeHidden();
});

test('add item with a typed barcode, then it scans onto an expense line', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new');
	await page.getByLabel('Name', { exact: true }).fill('Scan Rye Flour');
	await page.getByText('+ Add a package barcode').click();
	await page.getByLabel('Barcode', { exact: true }).fill(NEW_CODE);
	await page.getByLabel('Size', { exact: true }).fill('5');
	await page.locator('select[name="packageUnit"]').selectOption('lb');
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await itemTabs(page).getByRole('link', { name: 'Packages' }).click();
	await expect(
		page.locator('li', { hasText: '5 lb' }).getByText(/Barcode 071012010202/)
	).toBeVisible();

	await page.goto('/expenses/new');
	await addRow(page).fill(NEW_CODE);
	await addRow(page).press('Enter');
	await expect(itemRows(page)).toHaveCount(1);
	await expect(itemRows(page).first()).toContainText('Scan Rye Flour');
});

test('typing a known code shows Already in Inventory', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new');
	await page.getByText('+ Add a package barcode').click();
	const field = page.getByLabel('Barcode', { exact: true });
	await field.fill(NEW_CODE);
	await field.press('Enter');
	const box = page.getByRole('status').filter({ hasText: 'Already in Inventory' });
	await expect(box).toContainText('071012010202 is on Scan Rye Flour, 5 lb.');
	await expect(box.getByRole('link', { name: 'Open Scan Rye Flour' })).toHaveAttribute(
		'href',
		/\/inventory\/[^/]+$/
	);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('');
});

test('scan after typing a name keeps the name', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.route('**/inventory/barcode?*', (route) =>
		route.fulfill({
			json: { code: '0036000291452', known: null, name: 'Looked Up Flour' }
		})
	);
	await page.goto('/inventory/new');
	await page.getByLabel('Name', { exact: true }).fill('My Flour');
	await page.getByText('+ Add a package barcode').click();
	const field = page.getByLabel('Barcode', { exact: true });
	await field.fill('036000291452');
	await field.press('Enter');
	await expect(field).toHaveValue('036000291452');
	await expect(page.getByRole('status').filter({ hasText: 'New barcode' })).toHaveText(
		'New barcode 036000291452 · Now say what size the package is.'
	);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('My Flour');
});

test('the new-barcode note says whether the name was found', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	let name: string | null = 'Looked Up Flour';
	await page.route('**/inventory/barcode?*', (route) =>
		route.fulfill({ json: { code: '0036000291452', known: null, name } })
	);
	await page.goto('/inventory/new');
	await page.getByText('+ Add a package barcode').click();
	const field = page.getByLabel('Barcode', { exact: true });
	await field.fill('036000291452');
	await field.press('Enter');
	const note = page.getByRole('status').filter({ hasText: 'New barcode' });
	await expect(note).toHaveText(
		'New barcode 036000291452 · Name found online. Check it, then say what size the package is.'
	);
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Looked Up Flour');

	name = null;
	await page.goto('/inventory/new');
	await page.getByText('+ Add a package barcode').click();
	await field.fill('036000291452');
	await field.press('Enter');
	await expect(note).toHaveText(
		'New barcode 036000291452 · Type the name, then say what size the package is.'
	);
});

let honeyPath = '';

test('item page shows tabs and opens each from its link', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Sheet honey', '1', '2');
	honeyPath = new URL(page.url()).pathname;
	const tab = (name: string) => itemTabs(page).getByRole('link', { name });

	await page.goto(`${honeyPath}?tab=packages`);
	await expect(tab('Packages')).toHaveAttribute('aria-current', 'page');
	await expect(tab('Overview')).not.toHaveAttribute('aria-current', 'page');
	await page.goto(`${honeyPath}?tab=history`);
	await expect(tab('History')).toHaveAttribute('aria-current', 'page');
	await page.goto(honeyPath);
	await expect(tab('Overview')).toHaveAttribute('aria-current', 'page');
	await expect(tab('Overview')).toHaveAttribute('href', honeyPath);
	await expect(tab('Packages')).toHaveAttribute('href', `${honeyPath}?tab=packages`);
});

test('add stock from a sheet', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto(honeyPath);
	await page.getByRole('link', { name: '+ Add stock' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add stock' });
	await sheet.getByLabel('Quantity').fill('3');
	await sheet.getByLabel('Unit').selectOption('cup');
	await sheet.getByLabel('Cost per cup').fill('2');
	await sheet.getByRole('button', { name: 'Add stock' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('4 cup');
});

test('add stock without JavaScript keeps the sheet open on an error', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await signIn(page, 'Owner', 'correct horse');
	await page.goto(`${honeyPath}?sheet=stock`);
	const sheet = page.getByRole('dialog', { name: 'Add stock' });
	await sheet.getByLabel('Quantity').fill('5');
	await sheet.getByLabel('Cost per cup').fill('abc');
	await sheet.getByRole('button', { name: 'Add stock' }).click();
	await expect(sheet).toBeVisible();
	await expect(sheet.getByRole('alert')).toHaveText('Cost must be 0 or more');
	await expect(sheet.getByLabel('Quantity')).toHaveValue('5');
	await expect(sheet.getByLabel('Cost per cup')).toHaveValue('abc');
	await context.close();
});

test('set cost by hand from the Cost card', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto(honeyPath);
	const tile = page.getByRole('group', { name: 'Cost' });
	await expect(tile).toContainText('$2.00 / cup');
	await page
		.getByRole('region', { name: 'Cost' })
		.getByRole('link', { name: 'Set by hand' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Set cost by hand' });
	await sheet.getByLabel('Cost per cup').fill('5');
	await sheet.getByRole('button', { name: 'Set cost' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(tile).not.toContainText('$2.00 / cup');
	await expect(page.getByRole('region', { name: 'Cost' })).toContainText('Cost set by hand');
});

test('packages tab: add a package, add and remove a barcode, set a size, archive', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await addVolumeItem(page, 'Pkg rosewater', '1', '3');
	await itemTabs(page).getByRole('link', { name: 'Packages' }).click();
	await expect(page).toHaveURL(/\?tab=packages$/);

	await page.getByRole('link', { name: '+ Add package' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add package' });
	await sheet.getByLabel('Size').fill('2');
	await sheet.getByLabel('Unit').selectOption('cup');
	await sheet.getByLabel('Label').fill('Small bottle');
	await sheet.getByRole('button', { name: 'Add package' }).click();
	await expect(sheet).toHaveCount(0);
	const card = page.locator('li.card', { hasText: 'Small bottle' });
	await expect(card).toContainText('2 cup');
	await expect(card.locator('form').first()).toHaveAttribute('action', /^\?tab=packages&\//);

	const field = card.getByLabel('Add barcode to Small bottle');
	await field.fill('042100005264');
	await field.press('Enter');
	await expect(card.getByText('Barcode 042100005264')).toBeVisible();
	await card.getByRole('button', { name: 'Remove' }).click();
	await expect(card.getByText('Barcode 042100005264')).toHaveCount(0);

	// Switching the measure without a weight leaves the package needing a size.
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	await page
		.getByRole('dialog', { name: 'Measure Pkg rosewater by weight?' })
		.getByRole('button', { name: 'Switch anyway' })
		.click();
	const badge = itemTabs(page).getByRole('img', { name: 'Needs a size' });
	await expect(badge).toBeVisible();
	await itemTabs(page).getByRole('link', { name: 'Packages' }).click();
	await expect(card.getByText('Size needed')).toBeVisible();
	await card.getByLabel(/^Size/).fill('400');
	await card.getByRole('button', { name: 'Save size' }).click();
	await expect(card).toContainText('400 g');
	await expect(badge).toHaveCount(0);

	await card.locator('summary').click();
	await card.getByRole('button', { name: 'Archive' }).click();
	await expect(page.locator('li.card', { hasText: 'Small bottle' })).toHaveCount(0);
});

test('history tab: void keeps you on History and the voided toggle keeps the tab', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto(`${honeyPath}?tab=history`);
	const entry = page.getByRole('listitem').filter({ hasText: 'Cost set by hand' });
	await expect(entry.locator('form')).toHaveAttribute('action', '?tab=history&/void');
	await entry.getByText('Void...').click();
	await entry.getByLabel('Reason').fill('Typo');
	await entry.getByRole('button', { name: 'Void entry' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Cost set by hand' })).toHaveCount(0);
	await expect(page).toHaveURL(/\?tab=history$/);

	await page.getByRole('link', { name: 'Show voided entries' }).click();
	await expect(page).toHaveURL(/\?tab=history&voided=1$/);
	await expect(itemTabs(page).getByRole('link', { name: 'History' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(page.getByText('(Voided: Typo)')).toBeVisible();
	await expect(
		page.getByRole('listitem').filter({ hasText: 'Opening stock' }).first().locator('form')
	).toHaveAttribute('action', '?tab=history&/void&voided=1');
	await page.getByRole('link', { name: 'Hide voided entries' }).click();
	await expect(page).toHaveURL(/\?tab=history$/);
});
