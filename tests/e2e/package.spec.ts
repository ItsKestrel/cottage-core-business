import { expect, test, type Page } from '@playwright/test';
import { editorReady } from './editor';

// Runs after make.spec.ts (alphabetical, one worker), on the same data. Package pages are in the
// normal app area and show no money.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

// The toast's own message; warnings (an ingredient below zero) are listed under it.
const toast = (page: Page) => page.getByRole('status').locator('.message');
const sheet = (page: Page) => page.getByRole('dialog');
const ready = (page: Page) => page.getByRole('region', { name: 'Unpackaged goods on hand' });
const chipFor = (page: Page, product: string) =>
	page.getByRole('link', { name: new RegExp(`^${product} · up to`) });
const packForm = (page: Page) => page.locator('.pack[data-hydrated="true"]');
const noSideScroll = (page: Page) =>
	expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
		.toBeLessThanOrEqual(0);

/** A one-stage recipe that bakes `yieldCount` cookies a batch, made once from scratch. */
async function bakeCookies(page: Page, name: string, yieldCount: string) {
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('Makes how many (yield)').fill(yieldCount);
	await page
		.getByRole('group', { name: 'Stages' })
		.getByRole('button', { name: /^1 Make · finished$/ })
		.click();
	const settings = page.getByRole('dialog', { name: /^Stage \d+ settings$/ });
	await settings.getByLabel('Name', { exact: true }).fill('Bake');
	await settings.getByLabel('Counted in').selectOption({ label: 'Items' });
	await settings.getByLabel('Item name').fill('cookie');
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);

	await page.goto('/make');
	await page.getByRole('link', { name, exact: true }).click();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	await sheet(page).getByLabel('Batches').fill('1');
	await sheet(page).getByRole('button', { name: 'Continue' }).click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: `Finish - store ${name}` }).click();
	await expect(sheet(page).getByLabel('How many?')).toHaveValue(yieldCount);
	await sheet(page).getByRole('radio', { name: 'Pantry' }).check();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText(`Stored ${yieldCount} cookies ${name}`);
}

async function packagingItem(page: Page, name: string) {
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill(name);
	await page.getByRole('radio', { name: 'Packaging' }).check();
	await page.getByLabel('Measured by').selectOption('count');
	await page.getByLabel(/^On hand now/).fill('20');
	await page.getByLabel(/^Cost per/).fill('0.40');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).not.toHaveURL(/\/inventory\/new/);
}

let productId = '';

test('set up cookies, packaging and an assorted dozen', async ({ page }) => {
	test.setTimeout(120_000);
	await signIn(page);
	await bakeCookies(page, 'Pk chocolate chip', '36');
	await bakeCookies(page, 'Pk sugar', '20');
	await bakeCookies(page, 'Pk oatmeal', '8');
	await packagingItem(page, 'Pk box');
	await packagingItem(page, 'Pk label');

	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Pk assorted dozen');
	await page.getByLabel('Price').fill('18.00');
	const contents = page.getByRole('region', { name: 'Contents' });
	const packaging = page.getByRole('region', { name: 'Packaging' });
	for (const [i, name] of ['Pk chocolate chip', 'Pk sugar', 'Pk oatmeal'].entries()) {
		await contents.getByRole('button', { name: 'Add contents line' }).click();
		await contents.getByRole('combobox', { name: 'Contents item' }).nth(i).fill(name);
		await contents.getByRole('option', { name, exact: true }).click();
		await contents.getByLabel('Contents amount').nth(i).fill('4');
	}
	for (const [i, name] of ['Pk box', 'Pk label'].entries()) {
		await packaging.getByRole('button', { name: 'Add packaging line' }).click();
		await packaging.getByRole('combobox', { name: 'Packaging item' }).nth(i).fill(name);
		await packaging.getByRole('option', { name, exact: true }).click();
	}
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	productId = page.url().split('/').pop()!;
});

test('pack 2 assorted dozens with a swap', async ({ page }) => {
	await signIn(page);
	await page.getByRole('link', { name: 'Package', exact: true }).first().click();
	await expect(page).toHaveURL(/\/package$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Package' })).toBeVisible();
	const chip = ready(page).getByRole('listitem').filter({ hasText: 'Pk chocolate chip' });
	await expect(chip).toContainText('36 Pk chocolate chip');
	await expect(chip).toContainText(/Made .+ · Pantry/);
	await chip.getByRole('link').click();
	const row = chipFor(page, 'Pk assorted dozen');
	await expect(row).toContainText('up to 2');
	await row.click();

	await expect(page).toHaveURL(new RegExp(`/package\\?item=[0-9a-f-]{36}&product=${productId}$`));
	await expect(packForm(page)).toBeAttached();
	await page.getByLabel('How many packs?').fill('2');
	const takes = page.getByRole('region', { name: 'Takes' });
	await expect(takes.getByLabel('Take Pk chocolate chip')).toHaveValue('8');
	await expect(takes.getByLabel('Take Pk sugar')).toHaveValue('8');
	await expect(takes).toContainText('Pk chocolate chip (36 → 28)');
	await expect(takes).toContainText('2+2');
	await expect(takes).toContainText('Pk box, Pk label');
	const check = page.locator('.check');
	await expect(check).toHaveText('✓ 24 cookies for 2 dozen');

	// The day's swap: more sugar, less oatmeal. A total that's off warns while you type.
	await takes.getByLabel('Take Pk sugar').fill('10');
	await expect(check).toHaveText('26 cookies for 2 dozen - expected 24');
	await expect(takes).toContainText('Pk sugar (20 → 10)');
	await takes.getByLabel('Take Pk oatmeal').fill('6');
	await expect(takes).toContainText('Pk oatmeal (8 → 2)');
	await expect(check).toHaveText('✓ 24 cookies for 2 dozen');
	// No money on the screen.
	await expect(page.locator('main')).not.toContainText('$');

	await expect(page.getByRole('radio', { name: 'Fresh' })).toBeChecked();
	await page.getByRole('button', { name: 'Pack 2' }).click();
	await expect(page).toHaveURL(new RegExp(`/package\\?item=[0-9a-f-]{36}&product=${productId}$`));
	await expect(toast(page)).toHaveText('Packed 2 Pk assorted dozen');
	await expect(chip).toContainText('28 Pk chocolate chip');
	await expect(ready(page).getByRole('listitem').filter({ hasText: 'Pk sugar' })).toContainText(
		'10 Pk sugar'
	);
	await expect(ready(page).getByRole('listitem').filter({ hasText: 'Pk oatmeal' })).toContainText(
		'2 Pk oatmeal'
	);
	await expect(row).toContainText('up to 0');

	await page.goto('/products');
	await expect(page.getByRole('link', { name: /Pk assorted dozen/ })).toContainText(
		'2 fresh · 0 frozen'
	);
});

test('a pack shows in Make history and voids from there', async ({ page }) => {
	await signIn(page);
	await page.goto('/sessions');
	const entry = page.getByRole('listitem').filter({ hasText: 'Pk assorted dozen' });
	await expect(entry).toContainText('Packed 2 - Fresh');
	await entry.getByRole('link', { name: 'Pk assorted dozen' }).click();
	await expect(page).toHaveURL(/\/sessions\/pack\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Pk assorted dozen' })).toBeVisible();
	await expect(page.getByText('10 cookies Pk sugar')).toBeVisible();
	await page.getByLabel('Reason').fill('Packed by mistake');
	await page.getByRole('button', { name: 'Void pack' }).click();
	await expect(page.getByText('Voided: Packed by mistake')).toBeVisible();

	await page.goto('/package');
	await expect(
		ready(page).getByRole('listitem').filter({ hasText: 'Pk chocolate chip' })
	).toContainText('36 Pk chocolate chip');
	await ready(page).getByRole('listitem').filter({ hasText: 'Pk chocolate chip' }).click();
	await expect(chipFor(page, 'Pk assorted dozen')).toContainText('up to 2');
});

test('the pack button is disabled while posting', async ({ page }) => {
	await signIn(page);
	await page.goto(`/package/${productId}`);
	await expect(packForm(page)).toBeAttached();
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	const packing = (u: URL) => u.pathname === '/package' && u.search.includes('/pack');
	await page.route(packing, async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		await held;
		await route.continue();
	});
	await page.getByRole('radio', { name: 'Frozen' }).check();
	const button = page.getByRole('button', { name: 'Pack 1' });
	await button.click();
	await expect(page.locator('form[action$="/pack"] button[type="submit"]')).toBeDisabled();
	await expect(page.locator('form[action$="/pack"] button[type="submit"]')).toHaveText(
		'Packing...'
	);
	release();
	await expect(toast(page)).toHaveText('Packed 1 Pk assorted dozen');
	await page.unroute(packing);
});

test('phone: no sideways scroll at 390px', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await signIn(page);
	await page.goto('/package');
	await expect(page.getByRole('heading', { level: 1, name: 'Package' })).toBeVisible();
	await noSideScroll(page);
	await page.goto(`/package/${productId}`);
	await expect(packForm(page)).toBeAttached();
	await noSideScroll(page);
	const takes = page.getByRole('region', { name: 'Takes' });
	await expect(takes.getByLabel('Take Pk chocolate chip')).toBeVisible();
});

test('search filters the goods and shows No goods match', async ({ page }) => {
	await signIn(page);
	await page.goto('/package');
	const rows = ready(page).getByRole('listitem');
	const search = page.getByRole('searchbox', { name: 'Search goods' });
	await expect(rows.filter({ hasText: 'Pk oatmeal' })).toHaveCount(1);
	const all = await rows.count();
	expect(all).toBeGreaterThan(1);
	await search.fill('PK OAT');
	await expect(rows).toHaveCount(1);
	await expect(rows.first()).toContainText('Pk oatmeal');
	await search.fill('zzz');
	await expect(page.getByText('No goods match')).toBeVisible();
	await search.fill('');
	await expect(rows).toHaveCount(all);
});

test('pick a good then a product and pack without leaving the page', async ({ page }) => {
	await signIn(page);
	await page.goto('/package');
	const good = ready(page).getByRole('listitem').filter({ hasText: 'Pk chocolate chip' });
	await good.getByRole('link').click();
	await expect(good.getByRole('link')).toHaveAttribute('aria-current', 'true');
	await chipFor(page, 'Pk assorted dozen').click();
	await expect(packForm(page)).toBeAttached();
	await page.getByRole('button', { name: 'Pack 1' }).click();
	await expect(toast(page)).toHaveText('Packed 1 Pk assorted dozen');
	await expect(page).toHaveURL(/\/package\?item=[0-9a-f-]{36}&product=[0-9a-f-]{36}$/);
	await expect(good).toContainText('28 Pk chocolate chip');
});

test('phone: the pack form opens as a sheet', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await signIn(page);
	await page.goto('/package');
	await expect(sheet(page)).toHaveCount(0);
	await ready(page)
		.getByRole('listitem')
		.filter({ hasText: 'Pk chocolate chip' })
		.getByRole('link')
		.click();
	await expect(sheet(page)).toBeVisible();
	await expect(sheet(page).getByRole('link', { name: /^Pk assorted dozen · up to/ })).toBeVisible();
	await expect(packForm(page)).toBeAttached();
	await expect(sheet(page).getByRole('button', { name: /^Pack/ })).toBeVisible();
	await noSideScroll(page);
	await sheet(page).getByRole('link', { name: 'Close' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(page).toHaveURL(/\/package$/);
});

test('pack for an order from its page', async ({ page }) => {
	test.setTimeout(120_000);
	await signIn(page);
	// A one-cookie product, not for sale so the selling grids stay as they are.
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Pk single');
	await page.getByLabel('Price').fill('2.00');
	await page.getByText('More: taxable, for sale, colour, sort order').click();
	await page.getByLabel('For sale').uncheck();
	const contents = page.getByRole('region', { name: 'Contents' });
	await contents.getByRole('button', { name: 'Add contents line' }).click();
	await contents.getByRole('combobox', { name: 'Contents item' }).fill('Pk chocolate chip');
	await contents.getByRole('option', { name: 'Pk chocolate chip', exact: true }).click();
	await contents.getByLabel('Contents amount').fill('1');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Pk Packer');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	const tile = page.locator('.grid').getByRole('button', { name: /^Pk single,/ });
	for (let i = 0; i < 3; i++) await tile.click();
	await expect(tile.locator('.ct')).toHaveText('3');
	await page.getByRole('button', { name: 'Next: When' }).click();
	const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
	const due = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	await page.getByLabel('Due date').fill(due);
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	const orderUrl = page.url();
	await expect(page.locator('.overview[data-hydrated="true"]')).toBeAttached();
	const number = (await page.getByRole('heading', { level: 1 }).innerText()).match(/#(\d+)/)![1];

	const row = page.getByRole('region', { name: 'Items' }).locator('.item', {
		hasText: '3 × Pk single'
	});
	await row.getByRole('link', { name: /Pack for this order/ }).click();
	await expect(page).toHaveURL(/\/package\?item=[0-9a-f-]{36}&product=[0-9a-f-]{36}&order=/);
	await expect(packForm(page)).toBeAttached();
	await expect(page.getByText(`For #${number} Pk Packer`)).toBeVisible();
	await expect(page.getByLabel('How many packs?')).toHaveValue('3');
	await page.getByRole('button', { name: 'Pack 3' }).click();

	await expect(page).toHaveURL(orderUrl);
	await expect(toast(page)).toHaveText(`Packed 3 · 3 set aside for #${number}`);
	await expect(row.getByRole('checkbox', { name: /Set aside/ })).toBeChecked();

	// Leave it cancelled so the open orders stay as the later specs expect.
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Cancelled');
});

test('edit page keeps typed values when save fails', async ({ page }) => {
	await signIn(page);
	await page.goto(`/products/${productId}`);
	await page.getByRole('link', { name: 'Edit', exact: true }).first().click();
	await expect(page).toHaveURL(`/products/${productId}/edit`);
	await page.getByText('More: taxable, for sale, colour, sort order').click();
	await page.getByLabel('Sort order').fill('7');
	await page.getByLabel('Price').fill('');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('Enter a price like 3.00');
	await expect(page.getByLabel('Sort order')).toHaveValue('7');
	await expect(page.locator('details.more')).toHaveAttribute('open', '');
});

test('Enter on Edit saves and keeps the photo', async ({ page }) => {
	await signIn(page);
	await page.goto(`/products/${productId}/edit`);
	await page.getByLabel('Add photo').setInputFiles('tests/e2e/fixtures/receipt.jpg');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(`/products/${productId}`);
	await page.goto(`/products/${productId}/edit`);
	await expect(page.getByRole('button', { name: 'Remove photo' })).toBeVisible();
	await page.getByLabel('Price').press('Enter');
	await expect(page).toHaveURL(`/products/${productId}`);
	const res = await page.request.get(`/products/${productId}/photo`);
	expect(res.status()).toBe(200);
});

test('a new product whose contents have no cost shows no cost or profit', async ({ page }) => {
	await signIn(page);
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Price').fill('5.00');
	const contents = page.getByRole('region', { name: 'Contents' });
	await contents.getByRole('button', { name: 'Add contents line' }).click();
	await contents.getByRole('combobox', { name: 'Contents item' }).fill('Pk oatmeal');
	await contents.getByRole('option', { name: 'Pk oatmeal', exact: true }).click();
	await contents.getByLabel('Contents amount').fill('2');
	const cost = page.getByRole('region', { name: 'Cost' });
	await expect(cost.locator('div').filter({ hasText: /^Cost/ }).locator('dd')).toHaveText(
		'— Cost incomplete'
	);
	await expect(cost.locator('div').filter({ hasText: /^Cost/ })).not.toContainText('$');
	await expect(
		cost
			.locator('div')
			.filter({ hasText: /^Gross profit/ })
			.locator('dd')
	).toHaveText('—');
	await expect(cost.locator('div').filter({ hasText: /^Gross profit/ })).not.toContainText('%');
});
