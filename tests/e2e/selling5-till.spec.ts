import { expect, test, type Page } from '@playwright/test';
import { addStockByHand, expectStock } from './stock';

// Runs after selling4-menu.spec.ts (alphabetical, one worker), on the same data. Its product is
// named "Tl …" and its event is dated today; both are archived at the end, so later specs never
// see them.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const grid = (page: Page) => page.locator('.grid');
const hydrated = (page: Page) => expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
const synced = (page: Page) => expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
const ask = (page: Page) => page.getByRole('dialog', { name: 'Starting cash in the till?' });
const tillSheet = (page: Page) => page.getByRole('dialog', { name: 'Till', exact: true });
const tillPill = (page: Page) =>
	page.getByRole('banner').getByRole('button', { name: 'Till', exact: true });
const tillCard = (page: Page) => page.getByRole('region', { name: 'Till' });
const line = (page: Page, label: string) =>
	tillCard(page).locator('.ln').filter({ hasText: label });

let productId = '';
let eventUrl = '';

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	const page = await browser.newPage();
	await signIn(page);
	await page.goto('/products/new');
	await page.getByLabel('Name').fill('Tl tart');
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	productId = page.url().split('/').pop()!;
	await page.goto(`/products/${productId}?tab=stock`);
	await addStockByHand(page, 10, '0.80');
	await expectStock(page, 10, 0);

	await page.goto('/events/new');

	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByLabel('Date')).not.toHaveValue('');
	await page.getByLabel('Name').fill('Tl Fair');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	eventUrl = new URL(page.url()).pathname;
	await page.close();
});

test.afterAll(async ({ browser }) => {
	const page = await browser.newPage();
	try {
		await signIn(page);
		await page.goto(eventUrl);
		await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
		await page.getByLabel('More actions').click();
		await page.getByRole('button', { name: 'Archive event' }).click();
		await expect(page).toHaveURL(/\/calendar$/);
		await page.goto(`/products/${productId}/edit`);
		await page.getByRole('button', { name: 'Archive', exact: true }).click();
		await expect(page).toHaveURL(new RegExp(`/products/${productId}$`));
	} finally {
		await page.close();
	}
});

test('the till: start, sell for cash, count, and see the figure', async ({ page }) => {
	test.setTimeout(90_000);
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);

	// Skip holds for this visit; the next visit asks again.
	await expect(ask(page)).toBeVisible();
	await ask(page).getByRole('button', { name: 'Skip' }).click();
	await expect(ask(page)).toBeHidden();
	await page.goto('/sell/leftovers');
	await page.goto('/sell');
	await hydrated(page);
	await expect(ask(page)).toBeVisible();
	await ask(page).getByLabel('Starting cash').fill('100');
	await ask(page).getByRole('button', { name: 'Save' }).click();
	await expect(ask(page)).toBeHidden();

	// A cash sale.
	await grid(page)
		.getByRole('button', { name: /^Tl tart,/ })
		.click();
	await page
		.getByRole('region', { name: 'This sale' })
		.getByRole('button', { name: 'Cash' })
		.click();
	const cash = page.getByRole('dialog', { name: 'Cash' });
	await cash.getByRole('button', { name: 'Done' }).click();
	await expect(page.getByRole('status').filter({ hasText: /^Sold/ })).toContainText('$3.00');
	await synced(page);

	// The count: blind, and the start isn't asked for again.
	await tillPill(page).click();
	await expect(tillSheet(page).getByLabel('Starting cash')).toHaveCount(0);
	await tillSheet(page).getByLabel('Counted').fill('102');
	await tillSheet(page).getByRole('button', { name: 'Save count' }).click();
	await expect(tillSheet(page).getByRole('status')).toHaveText('Count saved');
	await expect(tillSheet(page)).not.toContainText('Expected');
	await tillSheet(page).getByRole('button', { name: 'Close' }).click();
	await synced(page);

	// Reopened, the screen doesn't ask again.
	await page.reload();
	await hydrated(page);
	await expect(grid(page).getByRole('button', { name: /^Tl tart,/ })).toBeVisible();
	await expect(ask(page)).toHaveCount(0);

	// The figure on the event's page.
	await page.goto('/sell/exit');
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).not.toHaveURL(/\/sell/);
	await page.goto(eventUrl);
	await expect(line(page, 'Started with')).toContainText('$100.00');
	await expect(line(page, '+ Cash sales')).toContainText('$3.00');
	await expect(line(page, 'Expected')).toContainText('$103.00');
	await expect(line(page, 'Counted')).toContainText('$102.00');
	await expect(line(page, 'Short')).toContainText('−$1.00');

	// A correction.
	await tillCard(page).getByLabel('Counted').fill('103');
	await tillCard(page).getByRole('button', { name: 'Save till' }).click();
	await expect(line(page, 'Even')).toContainText('$0.00');
	await expect(tillCard(page)).toContainText('Changed by');
});

test('offline: a count entered offline waits, then syncs once', async ({ page, context }) => {
	test.setTimeout(90_000);
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	// The service worker in control and /sell in its cache, as selling3-offline.spec.ts does.
	await page.evaluate(() => navigator.serviceWorker.ready);
	if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	await hydrated(page);
	await synced(page);
	await expect(ask(page)).toHaveCount(0);

	try {
		await context.setOffline(true);
		await expect(page.getByRole('banner').getByRole('button', { name: 'Offline' })).toBeVisible();
		await tillPill(page).click();
		await tillSheet(page).getByLabel('Counted').fill('105');
		await tillSheet(page).getByRole('button', { name: 'Save count' }).click();
		await expect(tillSheet(page).getByRole('status')).toHaveText('Count saved');
		await tillSheet(page).getByRole('button', { name: 'Close' }).click();
		await expect(page.locator('.grid[data-pending="1"]')).toBeAttached();
	} finally {
		await context.setOffline(false);
	}
	await synced(page);

	await page.goto('/sell/exit');
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).not.toHaveURL(/\/sell/);
	await page.goto(eventUrl);
	await expect(line(page, 'Counted')).toContainText('$105.00');
	await expect(line(page, 'Over')).toContainText('+$2.00');
});
