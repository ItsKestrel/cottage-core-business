import { expect, test, type Page } from '@playwright/test';

// Runs after recipes2-kitchen.spec.ts and before the selling specs (alphabetical, one worker), on the
// data earlier specs left. Owner has PIN 1234. Assertions are changes and agreements, never totals.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const tileValue = (page: Page, label: string) =>
	page
		.locator('.tile')
		.filter({ has: page.locator('.l', { hasText: label }) })
		.locator('.v');
const homeValue = (page: Page, label: string) =>
	page
		.locator('.box')
		.filter({ has: page.locator('.dim', { hasText: new RegExp(`^${label}$`) }) })
		.locator('.big');
const dollars = (text: string | null) => Math.round(Number(text!.replace(/[^0-9.-]/g, '')) * 100);

test('Reports matches Home for this month', async ({ page }) => {
	await signIn(page);
	await page.goto('/');
	const sales = await homeValue(page, 'Sales').textContent();
	const gross = await homeValue(page, 'Gross profit').textContent();
	const net = await homeValue(page, 'Net').textContent();

	await page.locator('a.plain').click();
	await expect(page).toHaveURL(/\/reports\?p=month/);
	await expect(tileValue(page, 'Sales')).toHaveText(sales!.trim());
	await expect(tileValue(page, 'Gross profit')).toHaveText(gross!.trim());
	await expect(page.locator('.ln.net .n')).toHaveText(net!.trim());
});

test("a sale raises today's sales", async ({ page }) => {
	await signIn(page);
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Rp bar');
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

	await page.goto('/reports?p=day');
	const before = dollars(await tileValue(page, 'Sales').textContent());

	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Rp bar,/ })
		.click();
	await page
		.getByRole('region', { name: 'This sale' })
		.getByRole('button', { name: 'Other', exact: true })
		.click();
	await expect(page.getByRole('status').filter({ hasText: /^Sold/ })).toContainText('Other');
	await expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/reports?p=day');
	expect(dollars(await tileValue(page, 'Sales').textContent())).toBe(before + 300);
});

test('period switch and arrows', async ({ page }) => {
	await signIn(page);
	await page.goto('/reports?p=week');
	const period = page.getByRole('navigation', { name: 'Period' });
	await period.getByRole('link', { name: 'Month' }).click();
	await expect(page).toHaveURL(/p=month/);

	const label = page.locator('.nav .label');
	const current = await label.textContent();
	await page.getByRole('link', { name: 'Previous' }).click();
	await expect(label).not.toHaveText(current!);

	await page.goto('/reports?p=month');
	await page.locator('.byday svg a').first().click();
	await expect(page).toHaveURL(/p=day/);
});

test('category drill-down', async ({ page }) => {
	await signIn(page);
	// A 90-day range holds the booth fee an earlier spec recorded 40 days back.
	const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
	await page.goto(`/reports?p=range&from=${day(90)}&to=${day(0)}`);
	const first = page.locator('a.cat').first();
	const name = (await first.locator('.name').textContent())!.trim();
	await first.click();
	await expect(page).toHaveURL(/\/reports\/expenses\?.*cat=/);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
});

test('CSV downloads', async ({ page }) => {
	await signIn(page);
	await page.goto('/reports/export');
	const download = page.waitForEvent('download');
	await page.getByRole('main').getByRole('link', { name: 'Sales', exact: true }).click();
	const file = await download;
	expect(file.suggestedFilename()).toMatch(/^sales-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
	const path = await file.path();
	const { readFileSync } = await import('node:fs');
	const first = readFileSync(path, 'utf8')
		.split(/\r?\n/)[0]
		.replace(/^\uFEFF/, '');
	expect(first).toBe(
		'date,time,sale_id,event,payment_type,product,qty,list_price,discount,charged,tax,cost,voided'
	);
});

test('event page shows event profit', async ({ page }) => {
	await signIn(page);
	await page.goto('/calendar?show=events');
	await page.getByRole('link', { name: /Or Booth Fair/ }).click();
	// The filtered calendar rides along as the back link.
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?back=%2Fcalendar%3Fshow%3Devents$/);
	await expect(
		page.getByRole('region', { name: /How it went/ }).getByText('Event profit', { exact: true })
	).toBeVisible();
	await page.getByRole('link', { name: '← Calendar' }).click();
	await expect(page).toHaveURL(/\/calendar\?show=events$/);
});

test('the calendar filter is kept in the view, month and day links', async ({ page }) => {
	await signIn(page);
	await page.goto('/calendar?show=events');
	const views = page.getByRole('navigation', { name: 'View' });
	await views.getByRole('link', { name: 'Month' }).click();
	await expect(page).toHaveURL(/view=month/);
	await expect(page).toHaveURL(/show=events/);
	await page
		.getByRole('navigation', { name: 'Show' })
		.getByRole('link', { name: 'Orders' })
		.click();
	await expect(page).toHaveURL(/view=month/);
	await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
	await expect(page).toHaveURL(/show=orders/);
	await page.getByRole('link', { name: 'Next month' }).click();
	await expect(page).toHaveURL(/show=orders/);
	await page.locator('.grid a[data-date]:not(.out)').first().click();
	await expect(page).toHaveURL(/view=list/);
	await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
	await expect(page).toHaveURL(/show=orders/);
	await views.getByRole('link', { name: 'List' }).click();
	await expect(page).toHaveURL(/show=orders/);
});

test('helper is forbidden', async ({ page }) => {
	await signIn(page, 'helper1', 'helper pass');
	const res = await page.goto('/reports');
	expect(res?.status()).toBe(403);
});

test('sidebar switches reports and keeps the period', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 1200, height: 900 });
	await page.goto('/reports/products?p=month&d=2026-05-10');
	const side = page.getByRole('complementary', { name: 'Sidebar' });
	const tax = side.getByRole('link', { name: 'Tax', exact: true });
	await expect(tax).toHaveAttribute('href', /p=month/);
	await expect(side.getByRole('link', { name: 'Products', exact: true }).last()).toHaveAttribute(
		'aria-current',
		'page'
	);
	await tax.click();
	await expect(page).toHaveURL(/\/reports\/tax\?.*p=month/);
	await expect(page).toHaveURL(/d=2026-05-10/);
});

test('no nested report links outside reports', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 1200, height: 900 });
	await page.goto('/orders');
	const side = page.getByRole('complementary', { name: 'Sidebar' });
	await expect(side.getByRole('link', { name: 'Reports', exact: true })).toBeVisible();
	await expect(side.getByRole('link', { name: 'Tax', exact: true })).toHaveCount(0);
});

test('phone dropdown switches reports and keeps the period', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 400, height: 800 });
	await page.goto('/reports/products?p=month&d=2026-05-10');
	await page.getByLabel('Report', { exact: true }).selectOption({ label: 'Tax' });
	await expect(page).toHaveURL(/\/reports\/tax\?.*p=month/);
	await expect(page).toHaveURL(/d=2026-05-10/);
});
