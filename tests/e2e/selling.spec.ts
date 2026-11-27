import { expect, test, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner with PIN 1234.
// Earlier specs leave other products on the grid; these use their own "Sl" products.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

async function openSelling(page: Page) {
	await signIn(page);
	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
}

const tile = (page: Page, name: string) =>
	page.locator('.grid').getByRole('button', { name: new RegExp(`^${name},`) });
const cart = (page: Page) => page.getByRole('region', { name: 'This sale' });
const pay = (page: Page, label: string) =>
	cart(page).getByRole('button', { name: label, exact: true });
const saleToast = (page: Page) => page.getByRole('status').filter({ hasText: /^Sold|undone/ });
const todayCount = async (page: Page) =>
	Number((await page.getByText(/^Today: \d+ sales?$/).textContent())!.match(/\d+/)![0]);

const ids: Record<string, string> = {};

async function product(page: Page, name: string, price: string, stock: number) {
	await page.goto('/products/new');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill(price);
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	ids[name] = page.url().split('/').pop()!;
	if (stock > 0) {
		const form = page.locator('form[action="?/addStock"]');
		await form.getByLabel('Quantity').fill(String(stock));
		await form.getByLabel('Cost each').fill('0.80');
		await form.getByRole('button', { name: 'Add stock' }).click();
		await expect(page.getByText(`Fresh ${stock} · Frozen 0`)).toBeVisible();
	}
}

test.beforeAll(async ({ browser }) => {
	const page = await browser.newPage();
	await signIn(page);
	await product(page, 'Sl cookie', '2.50', 40);
	await product(page, 'Sl brownie', '3.00', 12);
	await product(page, 'Sl lemon bar', '3.00', 0);
	await page.close();
});

test("tap two cookies and a brownie, pay Card, see the toast and today's count", async ({
	page
}) => {
	await openSelling(page);
	await expect(page.getByRole('banner')).toContainText('No event');
	const before = await todayCount(page);
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl brownie').click();
	await expect(tile(page, 'Sl cookie').locator('.ct')).toHaveText('2');
	await expect(cart(page)).toContainText('2 × Sl cookie');
	await expect(cart(page)).toContainText('$5.00');
	await expect(cart(page)).toContainText('1 × Sl brownie');
	await expect(cart(page).locator('.tot')).toContainText('$8.00');

	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 2 Sl cookie, 1 Sl brownie · $8.00 · Card');
	await expect(saleToast(page).getByRole('button', { name: 'Undo' })).toBeVisible();
	await expect(page.getByText(`Today: ${before + 1} sale`)).toBeVisible();
	await expect(cart(page)).not.toContainText('Sl cookie');
	await expect(tile(page, 'Sl cookie')).toContainText('38 left');
	// The total stays hidden.
	await expect(page.getByRole('banner')).not.toContainText('$8.00');
});

test('Cash shows change', async ({ page }) => {
	await openSelling(page);
	await tile(page, 'Sl cookie').click();
	await pay(page, 'Cash').click();
	const sheet = page.getByRole('dialog', { name: 'Cash' });
	await expect(sheet).toContainText('$2.50');
	await sheet.getByLabel(/Amount received/).fill('5');
	await expect(sheet).toContainText('Change $2.50');
	await sheet.getByRole('button', { name: 'Done' }).click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie · $2.50 · Cash');
	await expect(sheet).toHaveCount(0);
});

test('Undo restores stock', async ({ page }) => {
	await openSelling(page);
	const before = await todayCount(page);
	await expect(tile(page, 'Sl brownie')).toContainText('11 left');
	await tile(page, 'Sl brownie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl brownie');
	await expect(tile(page, 'Sl brownie')).toContainText('10 left');
	await expect(page.getByText(`Today: ${before + 1} sale`)).toBeVisible();
	await saleToast(page).getByRole('button', { name: 'Undo' }).click();
	await expect(saleToast(page)).toContainText('Sale undone');
	await expect(tile(page, 'Sl brownie')).toContainText('11 left');
	await expect(page.getByText(`Today: ${before} sale`)).toBeVisible();
});

test('a sold-out product still sells and shows Needs a count on its product page', async ({
	page
}) => {
	await openSelling(page);
	await expect(tile(page, 'Sl lemon bar')).toContainText('Sold out');
	await tile(page, 'Sl lemon bar').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl lemon bar · $3.00 · Card');
	await expect(tile(page, 'Sl lemon bar')).toContainText('Sold out');

	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(`/products/${ids['Sl lemon bar']}`);
	await expect(page.getByText('Needs a count')).toBeVisible();
	await expect(page.getByText('Fresh -1 · Frozen 0')).toBeVisible();
});

test('the pay button is disabled while posting, and taps meanwhile are kept', async ({ page }) => {
	await openSelling(page);
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	const selling = (u: URL) => u.pathname === '/sell' && u.search.includes('/sell');
	await page.route(selling, async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		await held;
		await route.continue();
	});
	await tile(page, 'Sl cookie').click();
	await pay(page, 'Card').click();
	await expect(pay(page, 'Card')).toBeDisabled();
	await expect(pay(page, 'Cash')).toBeDisabled();
	// The next customer's taps while the sale posts stay in the cart.
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl brownie').click();
	release();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie ·');
	await expect(cart(page).getByText('1 × Sl cookie')).toBeVisible();
	await expect(cart(page).getByText('1 × Sl brownie')).toBeVisible();
	await expect(pay(page, 'Card')).toBeEnabled();
	await page.unroute(selling);
});

test("an owner's PIN shows today's total until the next sale", async ({ page }) => {
	await openSelling(page);
	const bar = page.getByRole('banner');
	await bar.getByRole('button', { name: "Show today's total" }).click();
	const sheet = page.getByRole('dialog', { name: "Today's total" });
	await sheet.getByLabel('PIN').fill('0000');
	await sheet.getByRole('button', { name: 'Show', exact: true }).click();
	await expect(sheet.getByRole('alert')).toContainText('Wrong PIN. 4 tries left.');
	await sheet.getByLabel('PIN').fill('1234');
	await sheet.getByRole('button', { name: 'Show', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(bar.getByRole('button', { name: /^Today's total \$\d+\.\d\d$/ })).toBeVisible();

	await tile(page, 'Sl cookie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie');
	await expect(bar.getByRole('button', { name: "Show today's total" })).toHaveText('$ ••••');
});
