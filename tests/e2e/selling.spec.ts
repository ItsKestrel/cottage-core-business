import { expect, test, type Page } from '@playwright/test';
import { addStockByHand, expectStock } from './stock';

/** Today's date as the browser's local YYYY-MM-DD, for Booth sales' day view. */
function today(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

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
/** Everything this device saved has reached the server. */
const synced = (page: Page) => expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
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
		await page.goto(page.url().split('?')[0] + '?tab=stock');
		await addStockByHand(page, stock, '0.80');
		await expectStock(page, stock, 0);
	}
}

test.beforeAll(async ({ browser }) => {
	const page = await browser.newPage();
	await signIn(page);
	await product(page, 'Sl cookie', '2.50', 40);
	await product(page, 'Sl brownie', '3.00', 12);
	await product(page, 'Sl lemon bar', '3.00', 0);
	await product(page, 'Sl scone', '4.00', 10);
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
	await synced(page);

	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(`/products/${ids['Sl lemon bar']}?tab=stock`);
	await expect(page.getByText('Needs a count')).toBeVisible();
	await expectStock(page, -1, 0);
});

test('held stock shows on the tile and selling still works', async ({ page }) => {
	await signIn(page);
	await product(page, 'Sl held cookie', '2.00', 3);
	// An order for 2, with both set aside.
	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Sl Holder');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	const pick = page.locator('.grid').getByRole('button', { name: /^Sl held cookie,/ });
	await pick.click();
	await pick.click();
	await expect(pick.locator('.ct')).toHaveText('2');
	await page.getByRole('button', { name: 'Next: When' }).click();
	const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
	await page
		.getByLabel('Due date')
		.fill(
			`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
		);
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	await expect(page.locator('.overview[data-hydrated="true"]')).toBeAttached();
	const orderUrl = page.url();
	const row = page.getByRole('region', { name: 'Items' }).locator('.item', {
		hasText: '2 × Sl held cookie'
	});
	const more = row.getByRole('button', { name: /Set aside one more/ });
	await more.click();
	await expect(row).toContainText('1 of 2');
	await more.click();

	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await expect(tile(page, 'Sl held cookie')).toContainText('1 left · 2 held');
	// Selling the one free cookie, then one more that is held: both sales save.
	for (const left of ['Sold out · 2 held', 'Sold out · 2 held']) {
		await tile(page, 'Sl held cookie').click();
		await pay(page, 'Card').click();
		await expect(saleToast(page)).toContainText('Sold 1 Sl held cookie');
		await expect(tile(page, 'Sl held cookie')).toContainText(left);
	}
	await synced(page);

	// Cancel the order so later specs are unaffected.
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(orderUrl);
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Cancelled');
});

test('a sale shows its toast at once and reaches Sales', async ({ page }) => {
	await openSelling(page);
	// Hold the sync: paying must not wait on the network.
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	const sync = (u: URL) => u.pathname === '/sell/sync';
	await page.route(sync, async (route) => {
		await held;
		await route.continue();
	});
	await tile(page, 'Sl brownie').click();
	await tile(page, 'Sl brownie').click();
	await tile(page, 'Sl brownie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 3 Sl brownie · $9.00 · Card');
	await expect(cart(page)).not.toContainText('Sl brownie');
	release();
	await synced(page);
	await page.unroute(sync);

	await page.goto('/sell/exit');
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).not.toHaveURL(/\/sell/);
	await page.goto(`/reports/sales/booth?p=day&d=${today()}`);
	await expect(
		page.locator('a.sale:not(.void)').filter({ hasText: '3 Sl brownie' }).first()
	).toContainText('$9.00');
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

test('Regulars 10% on the sale', async ({ page }) => {
	await openSelling(page);
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl cookie').click();
	await cart(page).getByRole('button', { name: 'Discount', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Discount' });
	// The first saved chip has focus, not the typed field, so a phone keyboard stays down.
	await expect(sheet.locator('.chip').first()).toBeFocused();
	await expect(sheet.getByLabel('Or type one')).not.toBeFocused();
	// A typed value that can't be read shows an error and applies nothing.
	await sheet.getByLabel('Or type one').fill('lots');
	await sheet.getByRole('button', { name: 'Apply' }).click();
	await expect(sheet.getByRole('alert')).toContainText('Enter a discount like 10% or $2.00');
	await sheet.getByRole('button', { name: 'Regulars 10%' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(cart(page).locator('.tot')).toContainText('$4.50');
	await expect(cart(page)).toContainText('Discount 10%');
	await expect(cart(page)).toContainText('-$0.50');
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 2 Sl cookie · $4.50 · Card');
	await expect(cart(page).locator('.tot')).toContainText('$0.00');
});

test('$0.50 off one line', async ({ page }) => {
	await openSelling(page);
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl brownie').click();
	await cart(page)
		.getByRole('button', { name: /Sl cookie/ })
		.click();
	const line = page.getByRole('dialog', { name: 'Sl cookie' });
	await line.getByRole('button', { name: 'Discount', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Discount - Sl cookie' });
	await sheet.getByLabel('Or type one').fill('$0.50');
	await sheet.getByRole('button', { name: 'Apply' }).click();
	await expect(sheet).toHaveCount(0);
	await line.getByRole('button', { name: 'Done' }).click();
	const row = cart(page).getByRole('button', { name: /1 × Sl cookie/ });
	await expect(row.locator('s')).toHaveText('$2.50');
	await expect(row).toContainText('$2.00');
	await expect(cart(page).locator('.tot')).toContainText('$5.00');
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie, 1 Sl brownie · $5.00 · Card');
});

test('samples mode gives away 2 cookies', async ({ page }) => {
	await openSelling(page);
	const before = await todayCount(page);
	await expect(tile(page, 'Sl cookie')).toContainText(/\d+ left/);
	const left = Number((await tile(page, 'Sl cookie').textContent())!.match(/(\d+) left/)![1]);
	await page.getByRole('banner').getByRole('button', { name: 'Samples' }).click();
	const samples = page.getByRole('region', { name: 'Samples' });
	await expect(samples.getByRole('heading', { name: 'Samples' })).toBeVisible();
	await tile(page, 'Sl cookie').click();
	await tile(page, 'Sl cookie').click();
	await expect(samples).toContainText('2 × Sl cookie');
	// No money in Samples mode.
	await expect(samples).not.toContainText('$');
	await expect(samples.getByRole('button', { name: 'Card', exact: true })).toHaveCount(0);
	await samples.getByRole('button', { name: 'Give away' }).click();
	const toast = page.getByRole('status').filter({ hasText: /^Gave away/ });
	await expect(toast).toContainText('Gave away 2 Sl cookie');
	await expect(tile(page, 'Sl cookie')).toContainText(`${left - 2} left`);
	await expect(page.getByText(`Today: ${before} sale`)).toBeVisible();

	// A mistaken giveaway is undone from its toast, and the stock comes back.
	await toast.getByRole('button', { name: 'Undo' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Giveaway undone' })).toBeVisible();
	await expect(tile(page, 'Sl cookie')).toContainText(`${left} left`);
});

test('end of day freezes 3 and tosses 1 as Spoiled', async ({ page }) => {
	await openSelling(page);
	await page.getByRole('link', { name: 'End of day' }).click();
	await expect(page).toHaveURL(/\/sell\/leftovers$/);
	const row = page.locator('li').filter({ hasText: 'Sl scone' });
	await expect(row.getByLabel('Qty')).toHaveValue('10');
	await expect(row.getByLabel('Outcome')).toHaveValue('stock');
	await expect(row.getByLabel('Reason')).toHaveCount(0);
	await row.getByLabel('Qty').fill('3');
	await row.getByLabel('Outcome').selectOption('frozen');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(page.getByRole('status').filter({ hasText: 'Saved leftovers' })).toBeVisible();
	await expect(tile(page, 'Sl scone')).toContainText('7 left');

	await page.getByRole('link', { name: 'End of day' }).click();
	const again = page.locator('li').filter({ hasText: 'Sl scone' });
	await again.getByLabel('Qty').fill('1');
	await again.getByLabel('Outcome').selectOption('tossed');
	await again.getByLabel('Reason').selectOption('Spoiled');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(tile(page, 'Sl scone')).toContainText('6 left');

	// Selling mode keeps the device until the PIN.
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(`/products/${ids['Sl scone']}?tab=stock`);
	await expectStock(page, 6, 3);

	// A wrong End of day is repaired from the product page: the toss is voided with a reason.
	await page.goto(`/products/${ids['Sl scone']}?tab=history`);
	const toss = page.locator('.history li').filter({ hasText: 'Tossed (Spoiled): -1 fresh' });
	await toss.getByRole('button', { name: 'Void' }).click();
	const sheet = page.getByRole('dialog', { name: 'Void this entry?' });
	await sheet.getByLabel('Reason').fill('Was fine');
	await sheet.getByRole('button', { name: 'Void entry' }).click();
	await expect(page.getByText('Entry voided.')).toBeVisible();
	await page.goto(`/products/${ids['Sl scone']}?tab=stock`);
	await expectStock(page, 7, 3);
	await page.goto(`/products/${ids['Sl scone']}?tab=history`);
	await expect(page.locator('.history li').filter({ hasText: 'Tossed' })).toHaveCount(0);
});

test('Counted sets the stock to what was counted and clears Needs a count', async ({ page }) => {
	await signIn(page);
	await product(page, 'Sl count tart', '5.00', 1);
	await page.goto('/sell');
	await tile(page, 'Sl count tart').click();
	await tile(page, 'Sl count tart').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 2 Sl count tart');
	await synced(page);
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto(`/products/${ids['Sl count tart']}?tab=stock`);
	await expect(page.getByText('Needs a count')).toBeVisible();
	await page.getByRole('button', { name: 'Count', exact: true }).click();
	const count = page.getByRole('dialog', { name: 'Count' });
	await expect(count.getByLabel('Fresh')).toHaveValue('-1');
	await expect(count.getByLabel('Frozen')).toHaveValue('0');
	await count.getByLabel('Fresh').fill('0');
	await count.getByLabel('Frozen').fill('2');
	await count.getByRole('button', { name: 'Counted' }).click();
	await expect(page.getByText('Counted.')).toBeVisible();
	await expectStock(page, 0, 2);
	await expect(page.getByText('Needs a count')).toHaveCount(0);
	await page.goto(`/products/${ids['Sl count tart']}?tab=history`);
	await expect(page.locator('.history li').first()).toContainText('Counted: +1 fresh, +2 frozen');

	// Sold out on the selling screen still shows what is frozen.
	await page.goto('/sell');
	await expect(tile(page, 'Sl count tart')).toContainText('Sold out · 2 frozen');
	await expect(tile(page, 'Sl count tart')).toHaveAccessibleName(
		'Sl count tart, $5.00, Sold out · 2 frozen'
	);
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(`/products/${ids['Sl count tart']}/edit`);
	await page.getByRole('button', { name: 'Archive' }).click();
	await expect(page.getByText('Archived')).toBeVisible();
});

test('stock sheets freeze, thaw, count and add, and keep typed values on error', async ({
	page
}) => {
	await signIn(page);
	await product(page, 'Sl sheet bun', '3.00', 5);
	const sheetOf = (name: string) => page.getByRole('dialog', { name, exact: true });

	await page.getByRole('button', { name: 'Freeze', exact: true }).click();
	await sheetOf('Freeze').getByLabel('How many?').fill('1');
	await expect(sheetOf('Freeze')).toContainText('5 fresh → 4 fresh, 0 frozen → 1 frozen');
	await sheetOf('Freeze').getByRole('button', { name: 'Freeze 1' }).click();
	await expect(page.getByText('Frozen.')).toBeVisible();
	await expect(sheetOf('Freeze')).toHaveCount(0);
	await expectStock(page, 4, 1);

	await page.getByRole('button', { name: 'Thaw', exact: true }).click();
	await sheetOf('Thaw').getByLabel('How many?').fill('1');
	await sheetOf('Thaw').getByRole('button', { name: 'Thaw 1' }).click();
	await expect(page.getByText('Thawed.')).toBeVisible();
	await expectStock(page, 5, 0);

	await page.getByRole('button', { name: 'Add by hand' }).click();
	const add = sheetOf('Add stock by hand');
	await add.getByLabel('Quantity').fill('2');
	await add.getByRole('button', { name: 'Add stock' }).click();
	await expect(add.getByRole('alert')).toBeVisible();
	await expect(add.getByLabel('Quantity')).toHaveValue('2');
	await add.getByLabel('Cost each').fill('1.50');
	await add.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByText('Stock added.')).toBeVisible();
	await expectStock(page, 7, 0);

	await page.getByRole('button', { name: 'Count', exact: true }).click();
	await expect(sheetOf('Count').getByLabel('Fresh')).toHaveValue('7');
	await expect(sheetOf('Count').getByLabel('Frozen')).toHaveValue('0');
	await sheetOf('Count').getByRole('button', { name: 'Counted' }).click();
	await expect(page.getByText('Counted.')).toBeVisible();

	await page.goto(`/products/${ids['Sl sheet bun']}?tab=stock&sheet=count`);
	await expect(sheetOf('Count')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheetOf('Count')).toHaveCount(0);

	// Saving from a sheet opened by link closes it, and it stays closed once the post settles.
	await page.goto(`/products/${ids['Sl sheet bun']}?tab=stock&sheet=count`);
	await sheetOf('Count').getByLabel('Fresh').fill('6');
	await sheetOf('Count').getByRole('button', { name: 'Counted' }).click();
	await expect(page.getByText('Counted.')).toBeVisible();
	await expect(sheetOf('Count')).toHaveCount(0);
	await expectStock(page, 6, 0);
	await page.waitForTimeout(500);
	await expect(sheetOf('Count')).toHaveCount(0);

	// Escape closes a sheet and hands focus back to the button that opened it.
	await page.getByRole('button', { name: 'Thaw', exact: true }).click();
	await expect(sheetOf('Thaw')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheetOf('Thaw')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Thaw', exact: true })).toBeFocused();
});

test('hovering Checkout or New sale does not enter Selling mode; a click does', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/');
	const sellRequests: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (u.pathname.startsWith('/sell')) sellRequests.push(u.pathname);
	});
	const main = page.getByRole('navigation', { name: 'Main' });
	const checkout = main.getByRole('link', { name: 'Checkout' });
	const newSale = page.getByRole('link', { name: 'New sale' });
	await expect(checkout).toHaveAttribute('data-sveltekit-preload-data', 'off');
	await expect(newSale).toHaveAttribute('data-sveltekit-preload-data', 'off');
	await checkout.hover();
	await checkout.dispatchEvent('touchstart');
	await newSale.hover();
	await newSale.dispatchEvent('touchstart');
	await page.waitForTimeout(500);
	expect(sellRequests).toEqual([]);

	// The next click elsewhere is not sent to /sell/exit.
	await main.getByRole('link', { name: 'Products' }).click();
	await expect(page).toHaveURL(/\/products$/);
	await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();

	// A real click still enters Selling mode.
	await main.getByRole('link', { name: 'Home' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.getByRole('link', { name: 'New sale' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await page.goto('/products');
	await expect(page).toHaveURL(/\/sell\/exit/);
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/products$/);
});

test('with two events today the chooser asks, and the sale is tagged with the one picked', async ({
	page
}) => {
	const urls: string[] = [];
	try {
		await signIn(page);
		for (const name of ['Sl Morning market', 'Sl Evening fair']) {
			await page.goto('/events/new');
			await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
			await expect(page.getByLabel('Date')).not.toHaveValue('');
			await page.getByLabel('Name').fill(name);
			await page.getByRole('button', { name: 'Save event' }).click();
			await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
			urls.push(new URL(page.url()).pathname);
		}
		await page.goto('/sell');
		await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
		const sheet = page.getByRole('dialog', { name: 'Which event?' });
		await expect(sheet).toBeVisible();
		await sheet.getByRole('button', { name: 'Sl Evening fair' }).click();
		await expect(sheet).toBeHidden();
		await expect(page.getByRole('banner')).toContainText('Sl Evening fair');
		// With an event chosen, the till's starting cash is asked for; Skip holds for this visit.
		const till = page.getByRole('dialog', { name: 'Starting cash in the till?' });
		await till.getByRole('button', { name: 'Skip' }).click();
		// The pick is kept on the device: a reload does not ask again.
		await page.reload();
		await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
		await expect(page.getByRole('banner')).toContainText('Sl Evening fair');
		await expect(sheet).toBeHidden();
		// A new visit asks for the starting cash again.
		await till.getByRole('button', { name: 'Skip' }).click();

		await tile(page, 'Sl scone').click();
		await pay(page, 'Card').click();
		await expect(saleToast(page)).toContainText('Sold 1 Sl scone');
		await synced(page);
		// Leave Selling mode (its pages are all that opens inside it), then read the sale back.
		await page.goto('/sell/exit');
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Leave' }).click();
		await expect(page).not.toHaveURL(/\/sell/);
		await page.goto(`/reports/sales/booth?p=day&d=${today()}`);
		await page.getByLabel('Event', { exact: true }).selectOption({ label: 'Sl Evening fair' });
		await expect(page).toHaveURL(/event=/);
		await expect(page.locator('a.sale').first()).toContainText('Sl scone');
	} finally {
		// Archive both, even if the test failed, so later specs are not tagged with them.
		for (const url of urls) {
			try {
				await page.goto(url);
				await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
				await page.getByLabel('More actions').click();
				await page.getByRole('button', { name: 'Archive event' }).click();
				await expect(page).toHaveURL(/\/calendar$/);
			} catch (e) {
				console.error('cleanup: archiving an event failed', e);
			}
		}
	}
});

test('Settings → Payment types says offline selling is ready on localhost', async ({ page }) => {
	await signIn(page);
	await page.goto('/settings/selling');
	await expect(page).toHaveURL(/\/settings\/payment-types$/);
	await expect(page.getByText('Offline selling:')).toContainText('Ready on this device');
});

test('the pill shows Online and opens the sync sheet with Nothing waiting', async ({ page }) => {
	await openSelling(page);
	await synced(page);
	const pill = page.getByRole('banner').getByRole('button', { name: 'Online', exact: true });
	await expect(pill).toBeVisible();
	await pill.click();
	const sheet = page.getByRole('dialog', { name: 'Sync' });
	await expect(sheet).toContainText('Nothing waiting');
	await expect(sheet).not.toContainText("Couldn't save");
	await expect(sheet).not.toContainText('HTTPS');
	await sheet.getByRole('button', { name: 'Sync now' }).click();
	await expect(sheet).toContainText(/Last synced \d{1,2}:\d{2}/);
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);
});

test('offline: the sale waits on the device, and End of day, Lock and the total need a connection', async ({
	page,
	context
}) => {
	await openSelling(page);
	await synced(page);
	const banner = page.getByRole('banner');
	await context.setOffline(true);
	await expect(banner.getByRole('button', { name: 'Offline', exact: true })).toBeVisible();

	const needs = page.getByRole('status').filter({ hasText: 'Needs a connection' });
	await banner.getByRole('link', { name: 'End of day' }).click();
	await expect(needs).toBeVisible();
	await banner.getByRole('button', { name: 'Lock' }).click();
	await banner.getByRole('button', { name: "Show today's total" }).click();
	await expect(page.getByRole('dialog', { name: "Today's total" })).toHaveCount(0);
	await expect(page).toHaveURL(/\/sell$/);

	await tile(page, 'Sl cookie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie');
	const waiting = banner.getByRole('button', { name: 'Offline · 1 waiting', exact: true });
	await expect(waiting).toBeVisible();
	await waiting.click();
	const sheet = page.getByRole('dialog', { name: 'Sync' });
	await expect(sheet).toContainText('1 sale waiting');
	await expect(sheet).toContainText('Oldest from less than a minute ago');
	await sheet.getByRole('button', { name: 'Close' }).click();

	await context.setOffline(false);
	await expect(banner.getByRole('button', { name: 'Online', exact: true })).toBeVisible();
	await synced(page);
});

test('signing out with a sale waiting asks first', async ({ page }) => {
	await openSelling(page);
	await synced(page);
	// The server can't take the sale for now: it stays on the device.
	await page.route('**/sell/sync', (route) => route.fulfill({ status: 503, body: 'Down' }));
	await tile(page, 'Sl cookie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText('Sold 1 Sl cookie');
	await expect(
		page.getByRole('banner').getByRole('button', { name: 'Online · 1 waiting', exact: true })
	).toBeVisible();

	// The unlock page loads the device queue, then tries to sync it.
	const tried = page.waitForRequest('**/sell/sync');
	await page.getByRole('banner').getByRole('button', { name: 'Lock' }).click();
	await expect(page).toHaveURL(/\/unlock/);
	await tried;
	await page.getByRole('button', { name: 'Sign out instead' }).click();
	const confirm = page.getByRole('dialog', { name: 'Sign out' });
	await expect(confirm).toContainText(
		"1 sale on this device hasn't synced. They'll sync after you sign in again here. Sign out?"
	);
	await confirm.getByRole('button', { name: 'Cancel' }).click();
	await expect(confirm).toHaveCount(0);
	await expect(page).toHaveURL(/\/unlock/);

	// Back online, the sale drains (the unlock page syncs too) and nothing is lost.
	await page.unroute('**/sell/sync');
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page).not.toHaveURL(/\/unlock/);
	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await synced(page);
});

test('product page tabs, For sale switch and void from History', async ({ page }) => {
	await signIn(page);
	await product(page, 'Sl tabs bar', '3.00', 4);
	await page.goto(`/products/${ids['Sl tabs bar']}`);
	await expect(page.getByRole('heading', { name: 'Sl tabs bar' })).toBeVisible();
	await expect(page.getByText('4 fresh · 0 frozen')).toBeVisible();

	const forSale = page.getByRole('switch', { name: 'For sale' });
	await expect(forSale).toBeChecked();
	const off = page.waitForResponse(
		(r) => r.url().includes('forSale') && r.request().method() === 'POST'
	);
	await forSale.click();
	await expect(forSale).not.toBeChecked();
	await off;
	await page.reload();
	await expect(page.getByRole('switch', { name: 'For sale' })).not.toBeChecked();
	const on = page.waitForResponse(
		(r) => r.url().includes('forSale') && r.request().method() === 'POST'
	);
	await page.getByRole('switch', { name: 'For sale' }).click();
	await expect(page.getByRole('switch', { name: 'For sale' })).toBeChecked();
	await on;
	await page.reload();
	await expect(page.getByRole('switch', { name: 'For sale' })).toBeChecked();

	await page.getByRole('link', { name: 'History' }).click();
	const row = page.locator('.history li').filter({ hasText: 'Added by hand' });
	await row.getByRole('button', { name: 'Void' }).click();
	const sheet = page.getByRole('dialog', { name: 'Void this entry?' });
	await sheet.getByLabel('Reason').fill('typo');
	await sheet.getByRole('button', { name: 'Void entry' }).click();
	await expect(page.getByText('Entry voided.')).toBeVisible();
});
