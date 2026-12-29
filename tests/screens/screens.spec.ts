// The app's screens with no web server behind them: loads, saves, photos, scans and downloads all
// go through the build's own transport and platform. The data lives in the page, so each test
// starts empty and moves around by links, as a reload would lose it.
import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { editorReady } from '../e2e/editor';
import { addStockByHand, expectStock } from '../e2e/stock';

const PHOTO = readFileSync(resolve(import.meta.dirname, '../e2e/fixtures/receipt.jpg'));
const EAN = '4006381333931';

const test = base.extend({
	page: async ({ page }, use) => {
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`error: ${e.message}`));
		page.on('request', (r) => {
			const { protocol, pathname } = new URL(r.url());
			// Only the page itself and its own files may be asked for.
			if (
				protocol.startsWith('http') &&
				!/^\/(_app|icons)\//.test(pathname) &&
				!r.isNavigationRequest()
			)
				if (pathname !== '/manifest.webmanifest') problems.push(`request: ${pathname}`);
		});
		await use(page);
		expect(problems).toEqual([]);
	}
});

/** Goes to `path` as a click on a link does, without loading the page again. */
async function open(page: Page, path: string) {
	await page.evaluate((href) => {
		const a = document.createElement('a');
		a.href = href;
		document.body.append(a);
		a.click();
		a.remove();
	}, path);
	await expect(page).toHaveURL(new RegExp(`${path.replace(/[?[\]]/g, '\\$&')}$`));
}
async function start(page: Page, path = '/') {
	await page.goto(path);
	await expect(page.locator('html[data-hydrated]')).toBeAttached();
}
/** Sets what the device answers with. */
const device = (page: Page, set: Record<string, unknown>) =>
	page.evaluate((d) => {
		const w = window as unknown as { device?: Record<string, unknown> };
		w.device = { ...w.device, ...d };
	}, set);
const givePhoto = (page: Page) =>
	page.evaluate((b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const w = window as unknown as { device?: Record<string, unknown> };
		w.device = { ...w.device, photo: new File([bytes], 'cake.jpg', { type: 'image/jpeg' }) };
	}, PHOTO.toString('base64'));

async function addIngredient(page: Page, name: string) {
	await open(page, '/inventory/new');
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
}
async function addRecipe(page: Page, name: string, item: string) {
	await open(page, '/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('Makes how many (yield)').fill('8');
	const first = page.getByRole('group', { name: 'Ingredient 1', exact: true });
	await first.getByLabel('Amount').fill('500');
	await first.getByRole('combobox', { name: 'Item', exact: true }).fill(item);
	await first.getByRole('option', { name: item, exact: true }).click();
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
}
async function addProduct(page: Page, name: string) {
	await open(page, '/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill('2.50');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	return new URL(page.url()).pathname;
}

test('opens every main screen, directly and by link', async ({ page }) => {
	const screens: [string, RegExp][] = [
		['/orders', /^Orders/],
		['/recipes', /^Recipes/],
		['/products', /^Products/],
		['/inventory', /^Inventory/],
		['/make', /^Make/],
		['/expenses', /^Expenses/],
		['/calendar', /^Calendar|\d{4}/],
		['/reports', /^Reports/],
		['/settings', /^Settings/],
		['/more', /^More/]
	];
	await start(page);
	await expect(page.getByRole('link', { name: 'Checkout' }).first()).toBeVisible();
	for (const [path, heading] of screens) {
		await open(page, path);
		await expect(page.getByRole('heading', { level: 1 }), path).toHaveText(heading);
	}
	await open(page, '/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await start(page, '/recipes');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Recipes/);
});

test('an ingredient, recipe and product can be made and are still there after moving around', async ({
	page
}) => {
	await start(page);
	await addIngredient(page, 'Flour');
	await addRecipe(page, 'Scones', 'Flour');
	await addProduct(page, 'Scone box');

	for (const [path, name] of [
		['/inventory', 'Flour'],
		['/recipes', 'Scones'],
		['/products', 'Scone box']
	]) {
		await open(page, path);
		await expect(page.getByRole('link', { name }).first(), name).toBeVisible();
	}
});

test("a photo from the device's own picker saves, shows, is replaced and is removed", async ({
	page
}) => {
	await start(page);
	const product = await addProduct(page, 'Cake');
	await open(page, `${product}/edit`);
	await expect(page.locator('input[name="photo"]')).toBeHidden();
	await givePhoto(page);
	await page.getByRole('button', { name: 'Choose photo' }).click();
	await expect(page.getByText('cake.jpg')).toBeVisible();
	await page.getByRole('button', { name: /^Save/ }).click();
	await expect(page).toHaveURL(new RegExp(`${product}$`));
	const thumb = page.locator('.head img');
	await expect(thumb).toHaveAttribute('src', /^blob:/);
	await expect
		.poll(() => thumb.evaluate((i: HTMLImageElement) => i.naturalWidth))
		.toBeGreaterThan(0);

	await addIngredient(page, 'Sugar');
	await addRecipe(page, 'Sponge', 'Sugar');
	await givePhoto(page);
	await page.getByRole('button', { name: 'Choose photo' }).click();
	await page.getByRole('button', { name: 'Save photo' }).click();
	const photo = page.getByRole('img', { name: 'Photo of Sponge' });
	await expect(photo).toHaveAttribute('src', /^blob:/);
	const first = await photo.getAttribute('src');
	await page.getByRole('button', { name: 'Choose photo' }).click();
	await page.getByRole('button', { name: 'Replace photo' }).click();
	await expect(photo).not.toHaveAttribute('src', first!);
	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(photo).toHaveCount(0);

	await device(page, { broken: true });
	await page.getByRole('button', { name: 'Choose photo' }).click();
	await expect(page.getByRole('alert')).toHaveText("Couldn't get the photo");
});

test('a sale takes a product out of stock, and its CSV is saved by the device', async ({
	page
}) => {
	await start(page);
	const product = await addProduct(page, 'Cookie');
	await open(page, `${product}?tab=stock`);
	await addStockByHand(page, 5, '0.80');
	await open(page, '/sell');
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Cookie,/ })
		.click();
	await page
		.getByRole('region', { name: 'This sale' })
		.getByRole('button', { name: 'Card', exact: true })
		.click();
	await expect(page.getByRole('status').filter({ hasText: /^Sold/ })).toContainText('$2.50');
	await expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
	await open(page, `${product}?tab=stock`);
	await expectStock(page, 4, 0);

	await open(page, '/reports/sales');
	await page.getByRole('link', { name: 'Download CSV' }).click();
	await expect
		.poll(() =>
			page.evaluate(() => (window as never as { device?: any }).device?.saved?.text ?? '')
		)
		.toContain('Cookie');
	const name = await page.evaluate(() => (window as never as { device: any }).device.saved.name);
	expect(name).toMatch(/\.csv$/);
	await expect(page).toHaveURL(/\/reports\/sales$/);

	await device(page, { broken: true });
	await page.getByRole('link', { name: 'Download CSV' }).click();
	await expect(page.getByRole('alert')).toHaveText("Couldn't save the file");
});

test("the device's own scanner reads a barcode, and says when it can't", async ({ page }) => {
	await start(page);
	await open(page, '/inventory');
	// The first is a misread (its check digit is wrong); the third must never be asked for.
	await device(page, {
		codes: [
			['4006381333930', 'ean_13'],
			[EAN, 'ean_13'],
			['96385074', 'ean_8']
		]
	});
	await page.getByRole('button', { name: 'Scan' }).click();
	await expect(page).toHaveURL(new RegExp(`/inventory/new\\?barcode=${EAN}$`));
	expect(await page.evaluate(() => (window as never as { device: any }).device.read)).toBe(2);
	await expect(page.getByLabel('Barcode')).toHaveValue(EAN);

	await open(page, '/inventory');
	await device(page, { broken: true });
	await page.getByRole('button', { name: 'Scan' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a missing record shows the error page once', async ({ page }) => {
	let loads = 0;
	page.on('load', () => loads++);
	const missing = '/orders/00000000-0000-4000-8000-000000000000';
	await start(page, missing);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/not found/i);
	await page.waitForTimeout(500);
	expect(loads).toBe(1);
	await open(page, '/orders');
	await open(page, missing);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/not found/i);
	expect(loads).toBe(1);
});

test('two saves at once are both kept', async ({ page }) => {
	await start(page);
	await open(page, '/settings/payment-types?add=1');
	const dialog = page.getByRole('dialog', { name: 'Add a payment type' });
	await expect(dialog).toBeVisible();
	// The same form, sent twice before the first answer.
	await dialog.locator('form').evaluate((form: HTMLFormElement) => {
		const name = form.querySelector<HTMLInputElement>('input[name="label"]')!;
		name.value = 'Barter';
		form.requestSubmit();
		name.value = 'Zelle';
		form.requestSubmit();
	});
	await open(page, '/settings/payment-types');
	await expect(page.getByText('Barter', { exact: true })).toBeVisible();
	await expect(page.getByText('Zelle', { exact: true })).toBeVisible();
});

test('one person: no accounts, and Lock is the device’s own', async ({ page }) => {
	await start(page, '/more');
	await expect(page.getByRole('link', { name: 'Change password' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
	await open(page, '/settings');
	await expect(page.getByText('Auto-lock')).toBeVisible();
	await expect(page.getByText('Devices')).toHaveCount(0);
	await page.getByRole('button', { name: 'Lock', exact: true }).first().click();
	await expect(page.getByRole('heading', { name: 'Locked' })).toBeVisible();
});

test('locks itself when idle', async ({ page }) => {
	await page.clock.install();
	await start(page);
	await page.clock.fastForward('06:00');
	await expect(page.getByRole('heading', { name: 'Locked' })).toBeVisible();
});
