import { expect, test, type Page } from '@playwright/test';
import { addStockByHand, expectStock } from './stock';
import { skipTill, startTill } from './till';

// Runs after selling3-offline.spec.ts (alphabetical, one worker), on the same data. Its products
// are named "Mn …" and its events are dated today; both are archived at the end, so later specs
// never see them. Each test signs in afresh, so no event pick is carried between them.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const grid = (page: Page) => page.locator('.grid');
const tile = (page: Page, name: string) =>
	grid(page).getByRole('button', { name: new RegExp(`^${name},`) });
const mnTiles = (page: Page) => grid(page).getByRole('button', { name: /^Mn [a-z]+,/ });
const menuButton = (page: Page) => page.getByRole('button', { name: /^Menu · \d+$/ });
const allButton = (page: Page) => page.getByRole('button', { name: 'All products', exact: true });
const cart = (page: Page) => page.getByRole('region', { name: 'This sale' });
const saleToast = (page: Page) => page.getByRole('status').filter({ hasText: /^Sold/ });
const hydrated = (page: Page) => expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
const synced = (page: Page) => expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
const chooser = (page: Page) => page.getByRole('dialog', { name: 'Which event?' });
const eventPill = (page: Page, name: string) =>
	page.getByRole('banner').getByRole('button', { name, exact: true });
const planMenu = (page: Page) => page.getByRole('region', { name: /^Menu/ });

const products: Record<string, string> = {};
const events: string[] = [];

async function product(page: Page, name: string) {
	await page.goto('/products/new');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	products[name] = page.url().split('/').pop()!;
	await page.goto(page.url().split('?')[0] + '?tab=stock');
	await addStockByHand(page, 10, '0.80');
	await expectStock(page, 10, 0);
}

/** An event dated today (the form's default date), left open on its Plan tab. */
async function newEvent(page: Page, name: string) {
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByLabel('Date')).not.toHaveValue('');
	await page.getByLabel('Name').fill(name);
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	events.push(new URL(page.url()).pathname);
	await expect(page.locator('.plan[data-hydrated="true"]')).toBeAttached();
}

/** Puts the product on the open event's menu, bringing `qty`. */
async function bring(page: Page, name: string, qty: string) {
	await planMenu(page).getByText('+ add product').click();
	await planMenu(page).getByLabel('Find a product').fill(name);
	await planMenu(page)
		.getByRole('button', { name: `Add ${name}`, exact: true })
		.click();
	const input = planMenu(page).getByLabel(`Bring ${name}`, { exact: true });
	await input.fill(qty);
	const saved = page.waitForResponse(
		(r) => r.request().method() === 'POST' && decodeURIComponent(r.url()).includes('/setQty')
	);
	await input.press('Enter');
	expect((await saved).ok()).toBe(true);
}

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	const page = await browser.newPage();
	await signIn(page);
	for (const n of ['Mn cookie', 'Mn brownie', 'Mn scone']) await product(page, n);
	// The menu: brownie first, then cookie; the scone is left off.
	await newEvent(page, 'Mn Market');
	await bring(page, 'Mn brownie', '6');
	await bring(page, 'Mn cookie', '12');
	await page.reload();
	await expect(planMenu(page).getByLabel('Bring Mn brownie', { exact: true })).toHaveValue('6');
	await expect(planMenu(page).getByLabel('Bring Mn cookie', { exact: true })).toHaveValue('12');
	// Started, so the selling screen opens straight onto the grid.
	await startTill(page, events[0]);
	await page.close();
});

test.afterAll(async ({ browser }) => {
	const page = await browser.newPage();
	try {
		await signIn(page);
		for (const url of events) {
			await page.goto(url);
			await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
			await page.getByLabel('More actions').click();
			await page.getByRole('button', { name: 'Archive event' }).click();
			await expect(page).toHaveURL(/\/calendar$/);
		}
		for (const id of Object.values(products)) {
			await page.goto(`/products/${id}/edit`);
			await page.getByRole('button', { name: 'Archive', exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`/products/${id}$`));
		}
	} finally {
		await page.close();
	}
});

test('an event with a menu opens on its products', async ({ page }) => {
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await expect(eventPill(page, 'Mn Market')).toBeVisible();
	await expect(menuButton(page)).toHaveText('Menu · 2');
	await expect(menuButton(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(allButton(page)).toHaveAttribute('aria-pressed', 'false');
	// Only the menu's products, in its planned order; Other stays.
	await expect(grid(page).locator('button.it:not(.other)')).toHaveCount(2);
	await expect(mnTiles(page)).toHaveCount(2);
	await expect(mnTiles(page).nth(0)).toHaveAccessibleName(/^Mn brownie,/);
	await expect(mnTiles(page).nth(1)).toHaveAccessibleName(/^Mn cookie,/);
	await expect(grid(page).getByRole('button', { name: /^Other/ })).toBeVisible();
	const box = await menuButton(page).boundingBox();
	expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('All products marks the rest "not on menu"', async ({ page }) => {
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await allButton(page).click();
	await expect(allButton(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(menuButton(page)).toHaveAttribute('aria-pressed', 'false');
	await expect(mnTiles(page)).toHaveCount(3);
	await expect(tile(page, 'Mn scone')).toContainText('not on menu');
	await expect(tile(page, 'Mn cookie')).not.toContainText('not on menu');
	await expect(tile(page, 'Mn brownie')).not.toContainText('not on menu');
	await menuButton(page).click();
	await expect(tile(page, 'Mn scone')).toHaveCount(0);

	// On a phone the switch and the event name fit without sideways scroll.
	await page.setViewportSize({ width: 360, height: 740 });
	await expect(menuButton(page)).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
		.toBeLessThanOrEqual(0);
});

test('the switch goes back to Menu after a paid sale', async ({ page }) => {
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await allButton(page).click();
	await tile(page, 'Mn scone').click();
	// A sale in progress keeps All.
	await expect(allButton(page)).toHaveAttribute('aria-pressed', 'true');
	await tile(page, 'Mn cookie').click();
	await expect(allButton(page)).toHaveAttribute('aria-pressed', 'true');
	await cart(page).getByRole('button', { name: 'Card', exact: true }).click();
	await expect(saleToast(page)).toContainText('Sold 1 Mn scone, 1 Mn cookie');
	await expect(menuButton(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(tile(page, 'Mn scone')).toHaveCount(0);
	await synced(page);
});

test('an event without a menu has no switch, and switching back to the menu event opens on Menu', async ({
	page
}) => {
	await signIn(page);
	await newEvent(page, 'Mn Pop-up');
	await page.goto('/sell');
	await hydrated(page);
	// Two events today: the first visit asks.
	await chooser(page).getByRole('button', { name: 'Mn Market' }).click();
	await expect(chooser(page)).toBeHidden();
	await allButton(page).click();
	await expect(tile(page, 'Mn scone')).toBeVisible();

	await eventPill(page, 'Mn Market').click();
	await chooser(page).getByRole('button', { name: 'Mn Pop-up' }).click();
	// Its till hasn't been started: the question shows for it.
	await skipTill(page);
	await expect(eventPill(page, 'Mn Pop-up')).toBeVisible();
	await expect(menuButton(page)).toHaveCount(0);
	await expect(allButton(page)).toHaveCount(0);
	await expect(mnTiles(page)).toHaveCount(3);
	await expect(page.getByText('not on menu')).toHaveCount(0);

	await eventPill(page, 'Mn Pop-up').click();
	await chooser(page).getByRole('button', { name: 'Mn Market' }).click();
	await expect(eventPill(page, 'Mn Market')).toBeVisible();
	await expect(menuButton(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(mnTiles(page)).toHaveCount(2);
});

test('offline after loading still opens on the menu', async ({ page, context }) => {
	test.setTimeout(90_000);
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await chooser(page).getByRole('button', { name: 'Mn Market' }).click();
	await expect(chooser(page)).toBeHidden();
	// The service worker in control and /sell in its cache, as selling3-offline.spec.ts does.
	await page.evaluate(() => navigator.serviceWorker.ready);
	if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	await page.reload();
	await hydrated(page);
	await expect.poll(() => page.evaluate(async () => !!(await caches.match('/sell')))).toBe(true);
	await synced(page);

	try {
		await context.setOffline(true);
		await expect(page.getByRole('banner').getByRole('button', { name: 'Offline' })).toBeVisible();
		await allButton(page).click();
		await page.reload();
		await hydrated(page);
		await expect(eventPill(page, 'Mn Market')).toBeVisible();
		await expect(menuButton(page)).toHaveText('Menu · 2');
		await expect(menuButton(page)).toHaveAttribute('aria-pressed', 'true');
		await expect(mnTiles(page)).toHaveCount(2);
	} finally {
		await context.setOffline(false);
	}
});
