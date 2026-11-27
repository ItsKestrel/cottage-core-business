import { expect, test, type Page } from '@playwright/test';

// Runs after selling.spec.ts and foundation.spec.ts (alphabetical, one worker): Owner has PIN 1234 and
// the saved discount "Regulars 10%". The whole day at a market, end to end. The "Sf" products are this
// spec's own, so other specs' stock and counts are untouched. Tax and the event are put back at the end.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const tile = (page: Page, name: string) =>
	page.locator('.grid').getByRole('button', { name: new RegExp(`^${name},`) });
const cart = (page: Page) => page.getByRole('region', { name: 'This sale' });
const pay = (page: Page, label: string) =>
	cart(page).getByRole('button', { name: label, exact: true });
/** Everything this device saved has reached the server. */
const synced = (page: Page) => expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
const saleToast = (page: Page) => page.getByRole('status').filter({ hasText: /^Sold|undone/ });

const cents = (text: string) => Math.round(Number(text.replace(/[^0-9.-]/g, '')) * 100);
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
/** Included-price tax: the part of a total that is tax, half away from zero to the cent. */
const includedTax = (totalCents: number, bps: number) => {
	const x = (totalCents * bps) / (10000 + bps);
	return Math.sign(x) * Math.round(Math.abs(x));
};

let before: { mode: string; rate: string } | null = null;
let homeSalesBefore = 0;
let eventUrl = '';

async function homeSales(page: Page) {
	await page.goto('/');
	const box = page.locator('.money .box').filter({ hasText: /^Sales/ });
	return cents((await box.locator('.big').textContent())!);
}

test.beforeAll(async ({ browser }) => {
	const page = await browser.newPage();
	await signIn(page);
	await page.goto('/products/new');
	await page.getByLabel('Name').fill('Sf cookie');
	await page.getByLabel('Price').fill('2.50');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	const form = page.locator('form[action="?/addStock"]');
	await form.getByLabel('Quantity').fill('20');
	await form.getByLabel('Cost each').fill('0.80');
	await form.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByText('Fresh 20 · Frozen 0')).toBeVisible();
	await page.close();
});

test('set included tax at 7% and check the saved discount Regulars 10%', async ({ page }) => {
	await signIn(page);
	homeSalesBefore = await homeSales(page);
	await page.goto('/settings');
	before = {
		mode: (await page.getByLabel('Included in price').isChecked())
			? 'Included in price'
			: (await page.getByLabel('Added at checkout').isChecked())
				? 'Added at checkout'
				: 'Off',
		rate: await page.getByLabel('Default rate (%)').inputValue()
	};
	await page.getByLabel('Included in price').check();
	await page.getByLabel('Default rate (%)').fill('7');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
	await page.reload();
	await expect(page.getByLabel('Included in price')).toBeChecked();
	await expect(page.getByLabel('Default rate (%)')).toHaveValue('7');

	// The discount was saved earlier by foundation.spec; it must be there to use.
	await page.goto('/settings/selling');
	await expect(page.getByLabel('Name of Regulars 10%')).toBeVisible();
});

test("create today's Holiday Market with a 6.5% override", async ({ page }) => {
	await signIn(page);
	await page.goto('/events/new');
	await expect(page.getByLabel('Date')).not.toHaveValue('');
	await page.getByLabel('Name').fill('Holiday Market');
	await page.getByLabel('Tax rate for this event (%)').fill('6.5');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events$/);
	const link = page.getByRole('link', { name: /Holiday Market/ });
	await expect(link).toContainText('6.5%');
	eventUrl = new URL((await link.getAttribute('href'))!, page.url()).pathname;
});

test('the whole selling day: cash, discount card, undo, sample, end of day, exit', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/');
	await page.getByRole('link', { name: 'New sale' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByRole('banner')).toContainText('Holiday Market');

	// 2 cookies, Cash, $10 received: change shown.
	await tile(page, 'Sf cookie').click();
	await tile(page, 'Sf cookie').click();
	await pay(page, 'Cash').click();
	const sheet = page.getByRole('dialog', { name: 'Cash' });
	await expect(sheet).toContainText('$5.00');
	await sheet.getByLabel(/Amount received/).fill('10');
	await expect(sheet).toContainText('Change $5.00');
	await sheet.getByRole('button', { name: 'Done' }).click();
	await expect(saleToast(page)).toContainText('Sold 2 Sf cookie · $5.00 · Cash');

	// Regulars 10% on a sale, paid Card, then undone.
	await tile(page, 'Sf cookie').click();
	await cart(page).getByRole('button', { name: 'Discount', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Discount' })
		.getByRole('button', { name: 'Regulars 10%' })
		.click();
	await expect(cart(page).locator('.tot')).toContainText('$2.25');
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sf cookie · $2.25 · Card');
	// Synced first, so the Undo is a void that Sales shows.
	await synced(page);
	await saleToast(page).getByRole('button', { name: 'Undo' }).click();
	await expect(saleToast(page)).toContainText('Sale undone');
	await expect(tile(page, 'Sf cookie')).toContainText('18 left');

	// One sample.
	await page.getByRole('banner').getByRole('button', { name: 'Samples' }).click();
	const samples = page.getByRole('region', { name: 'Samples' });
	await tile(page, 'Sf cookie').click();
	await samples.getByRole('button', { name: 'Give away' }).click();
	await expect(page.getByRole('status').filter({ hasText: /^Gave away/ })).toContainText(
		'Gave away 1 Sf cookie'
	);
	await expect(tile(page, 'Sf cookie')).toContainText('17 left');
	// End of day reads the server's stock.
	await synced(page);

	// End of day: freeze the rest.
	await page.getByRole('link', { name: 'End of day' }).click();
	await expect(page).toHaveURL(/\/sell\/leftovers$/);
	const row = page.locator('li').filter({ hasText: 'Sf cookie' });
	await expect(row.getByLabel('Qty')).toHaveValue('17');
	await row.getByLabel('Outcome').selectOption('frozen');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(tile(page, 'Sf cookie')).toContainText('Sold out');

	// Exit asks for the PIN.
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('Sales shows the market sale at 6.5% tax and the voided one; Home counts this month', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/sales');
	const market = page.locator('a.card').filter({ hasText: 'Holiday Market' });
	await expect(market).toHaveCount(2);
	const live = market.filter({ hasNot: page.getByText('Voided') });
	const voided = market.filter({ has: page.getByText('Voided') });
	await expect(live).toHaveCount(1);
	await expect(live).toContainText('$5.00');
	await expect(live).toContainText('Cash');
	await expect(voided).toHaveCount(1);
	await expect(voided).toContainText('$2.25');

	const tax = includedTax(500, 650);
	expect(tax).toBe(31);
	await live.click();
	await expect(page.getByRole('heading', { name: 'Sale · $5.00' })).toBeVisible();
	await expect(page.locator('dt', { hasText: 'Tax included (6.5%)' }).locator('+ dd')).toHaveText(
		money(tax)
	);

	await page.goto('/sales');
	await voided.click();
	await expect(page.getByText('Voided: Undone')).toBeVisible();

	// Home: this month's sales rose by the live sale without its tax; the void and sample add nothing.
	expect(await homeSales(page)).toBe(homeSalesBefore + (500 - tax));
});

test('Home marks a sold-out product that needs a count', async ({ page }) => {
	await signIn(page);
	await page.goto('/');
	// selling.spec sold a lemon bar with none in stock; it stays flagged until counted. It has no
	// fresh or frozen stock (-1), so it shows in Ready to sell.
	const row = page.locator('li').filter({ hasText: 'Sl lemon bar' });
	await expect(row).toContainText('Needs a count');
});

test.afterAll(async ({ browser }) => {
	// Put the state back for later specs. Each step is independent: one failing must not skip the other.
	const page = await browser.newPage();
	try {
		await signIn(page);
		// Archive the event first: a leftover one today would tag later sales and block the phone test.
		if (eventUrl) {
			try {
				await page.goto(eventUrl);
				await page.getByRole('button', { name: 'Archive event' }).click();
				await expect(page).toHaveURL(/\/events$/);
			} catch (e) {
				console.error('cleanup: archiving Holiday Market failed', e);
			}
		}
		// Only restore tax if the flow captured the old settings, i.e. it got as far as changing them.
		if (before) {
			try {
				await page.goto('/settings');
				await page.getByLabel(before.mode).check();
				await page.getByLabel('Default rate (%)').fill(before.rate);
				await page.getByRole('button', { name: 'Save', exact: true }).click();
				await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
			} catch (e) {
				console.error('cleanup: restoring tax settings failed', e);
			}
		}
	} finally {
		await page.close();
	}
});
