import { expect, test, type Page } from '@playwright/test';

// Runs before reports.spec.ts and the selling specs (alphabetical, one worker), on the data earlier
// specs left. It adds a "Rs" product and sells one, and picks up one order, both today. Assertions
// are changes and agreements, never totals.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const dollars = (text: string | null) => Math.round(Number(text!.replace(/[^0-9.-]/g, '')) * 100);
const tile = (page: Page, label: string) =>
	page.locator('.tile').filter({ has: page.locator('.l', { hasText: new RegExp(`^${label}$`) }) });

function today(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('a booth sale and a picked-up order show on the Sales report', async ({ page }) => {
	await signIn(page);
	await page.goto(`/reports/sales?p=day&d=${today()}`);
	const before = dollars(await tile(page, 'Sales').locator('.v').textContent());

	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Rs bar');
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Rs bar,/ })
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

	// A custom order, picked up today.
	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Rs Buyer');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: /^\+ Custom item/ }).click();
	const custom = page.getByRole('dialog', { name: 'Custom item' });
	await custom.getByLabel('What is it').fill('Rs cake');
	await custom.getByLabel('Price each').fill('20.00');
	await custom.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(custom).toHaveCount(0);
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(today());
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	await page.getByRole('button', { name: 'Picked up' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Picked up' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Picked up');

	// The Overview's Sales tile opens the report.
	await page.goto(`/reports?p=day&d=${today()}`);
	await page.locator('a.tile', { hasText: 'Sales' }).click();
	await expect(page).toHaveURL(/\/reports\/sales\?p=day/);
	await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
	await expect(page.getByRole('link', { name: /^Booth sales →/ })).toHaveAttribute(
		'href',
		/\/reports\/sales\/booth\?p=day/
	);
	await expect(page.getByRole('link', { name: /^Orders →/ })).toHaveAttribute(
		'href',
		/\/reports\/orders\?p=day/
	);
	expect(dollars(await tile(page, 'Sales').locator('.v').textContent())).toBe(before + 300 + 2000);
});

test('Download CSV gives the all-sales file', async ({ page }) => {
	await signIn(page);
	await page.goto('/reports/sales?p=week');
	const href = await page.getByRole('link', { name: 'Download CSV' }).getAttribute('href');
	expect(href).toMatch(/^\/reports\/export\/all-sales\?p=week/);
	const res = await page.request.get(href!);
	expect(res.status()).toBe(200);
	expect(res.headers()['content-type']).toContain('text/csv');
	expect((await res.text()).replace(/^\uFEFF/, '').split(/\r?\n/)[0]).toBe(
		'date,time,channel,reference,event_or_customer,payment_type,product,qty,list_price,discount,charged,tax,cost,voided'
	);
});

test('Booth sales: filters survive a period change and a sale opens its page', async ({ page }) => {
	await signIn(page);
	await page.goto(`/reports/sales?p=day&d=${today()}`);
	await page.getByRole('link', { name: /^Booth sales →/ }).click();
	await expect(page).toHaveURL(/\/reports\/sales\/booth\?p=day/);
	await expect(page.getByRole('heading', { level: 1, name: 'Booth sales' })).toBeVisible();
	await expect(page.locator('a.sale', { hasText: 'Rs bar' })).toBeVisible();

	await page.getByLabel('Payment', { exact: true }).selectOption('Other');
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(page).toHaveURL(/pay=Other/);
	await expect(page.getByRole('link', { name: /Clear Other/ })).toBeVisible();

	await page.getByRole('link', { name: 'Previous' }).click();
	await expect(page).toHaveURL(/pay=Other/);
	await page.getByRole('link', { name: 'Next' }).click();
	await expect(page).toHaveURL(/pay=Other/);
	await expect(page.getByLabel('Payment', { exact: true })).toHaveValue('Other');

	await page.locator('a.sale', { hasText: 'Rs bar' }).first().click();
	await expect(page).toHaveURL(/\/reports\/sales\/booth\/[0-9a-f-]{36}\?p=day/);
});
