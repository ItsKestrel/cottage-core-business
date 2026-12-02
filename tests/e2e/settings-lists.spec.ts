import { expect, test, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner and "Regulars 10%".
// Leaves the seeded payment types active in their order; "Zelle Pay" ends up archived.
async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const row = (page: Page, name: string) =>
	page.getByRole('link', { name: new RegExp(`^${esc(name)}( |$)`) });
async function openSheet(page: Page, name: string) {
	await row(page, name).click();
	const sheet = page.getByRole('dialog', { name, exact: true });
	await expect(sheet).toBeVisible();
	return sheet;
}
const names = (page: Page) => page.locator('a.item .name').allTextContents();

test('payment types: add, rename, move, archive, restore, and keep at least one', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/settings/payment-types');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Payment types' })).toBeVisible();

	await page.getByRole('link', { name: '+ add payment type' }).click();
	const add = page.getByRole('dialog', { name: 'Add a payment type' });
	await add.getByLabel('Name', { exact: true }).fill('Zelle');
	await add.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(add).toHaveCount(0);
	await expect(row(page, 'Zelle')).toBeVisible();

	let sheet = await openSheet(page, 'Zelle');
	await sheet.getByLabel('Name', { exact: true }).fill('Zelle Pay');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(row(page, 'Zelle Pay')).toBeVisible();

	sheet = await openSheet(page, 'Zelle Pay');
	await expect(sheet.getByRole('button', { name: 'Move down' })).toHaveCount(0);
	const before = await names(page);
	await sheet.getByRole('button', { name: 'Move up' }).click();
	await expect(sheet).toHaveCount(0);
	const at = before.indexOf('Zelle Pay');
	await expect(page.locator('a.item .name').nth(at - 1)).toHaveText('Zelle Pay');

	sheet = await openSheet(page, 'Zelle Pay');
	await sheet.getByRole('button', { name: 'Archive' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(row(page, 'Zelle Pay')).toHaveCount(0);
	await page.getByText('Archived (1)').click();
	await page.getByRole('button', { name: 'Restore Zelle Pay' }).click();
	await expect(page.getByText('Archived (1)')).toHaveCount(0);
	await expect(row(page, 'Zelle Pay')).toBeVisible();

	// Archive all but the first, then the last one left is refused inside its sheet.
	const live = await names(page);
	const others = live.slice(1);
	// Only what this test archived gets restored, so a failure part-way isn't hidden by the cleanup.
	const archivedHere: string[] = [];
	try {
		for (const name of others) {
			sheet = await openSheet(page, name);
			await sheet.getByRole('button', { name: 'Archive' }).click();
			await expect(sheet).toHaveCount(0);
			archivedHere.push(name);
		}
		sheet = await openSheet(page, live[0]);
		await sheet.getByRole('button', { name: 'Archive' }).click();
		await expect(sheet.getByRole('alert')).toHaveText('Keep at least one payment type');
		await expect(sheet).toBeVisible();
		await sheet.getByRole('button', { name: 'Cancel' }).click();
		await expect(sheet).toHaveCount(0);
	} finally {
		await page.goto('/settings/payment-types');
		await page.waitForLoadState('networkidle');
		for (const name of archivedHere.filter((n) => n !== 'Zelle Pay')) {
			const summary = page.locator('summary', { hasText: 'Archived (' });
			if (!(await page.locator('details').evaluate((d) => (d as HTMLDetailsElement).open)))
				await summary.click();
			await page.getByRole('button', { name: `Restore ${name}`, exact: true }).click();
			await expect(row(page, name)).toBeVisible();
		}
	}
});

test('the discount sheet edits the amount', async ({ page }) => {
	await signIn(page);
	await page.goto('/settings/discounts');
	await page.waitForLoadState('networkidle');

	await page.getByRole('link', { name: '+ add discount' }).click();
	const add = page.getByRole('dialog', { name: 'Add a saved discount' });
	await add.getByLabel('Name', { exact: true }).fill('Lists coupon');
	await add.getByLabel('Amount (10% or $2.00)').fill('$2.00');
	await add.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(add).toHaveCount(0);
	await expect(row(page, 'Lists coupon')).toContainText('$2.00');

	let sheet = await openSheet(page, 'Lists coupon');
	await expect(sheet.getByLabel('Amount (10% or $2.00)')).toHaveValue('$2.00');
	await sheet.getByLabel('Amount (10% or $2.00)').fill('ten');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet.getByRole('alert')).toHaveText('Enter an amount like 10% or $2.00');
	await sheet.getByLabel('Amount (10% or $2.00)').fill('10%');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(row(page, 'Lists coupon')).toContainText('10%');

	// A sheet opened from its link closes back to the bare page, so a refresh doesn't reopen it.
	const id = new URL(
		(await row(page, 'Lists coupon').getAttribute('href'))!,
		page.url()
	).searchParams.get('item');
	await page.goto(`/settings/discounts?item=${id}`);
	await page.waitForLoadState('networkidle');
	sheet = page.getByRole('dialog', { name: 'Lists coupon', exact: true });
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page).toHaveURL(/\/settings\/discounts$/);
	await page.reload();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// Tidy up so later specs only see their own discounts.
	sheet = await openSheet(page, 'Lists coupon');
	await sheet.getByRole('button', { name: 'Archive' }).click();
	await expect(row(page, 'Lists coupon')).toHaveCount(0);
});

test('list pages work without JavaScript', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await signIn(page);
	await page.goto('/settings/discounts');
	await page.getByRole('link', { name: '+ add discount' }).click();
	await expect(page).toHaveURL(/\?add=1$/);
	await expect(page.getByRole('heading', { name: 'Add a saved discount' })).toBeVisible();
	await page.getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/settings\/discounts$/);
	await row(page, 'Regulars 10%').click();
	await expect(page).toHaveURL(/\?item=/);
	await expect(page.getByLabel('Amount (10% or $2.00)')).toHaveValue('10%');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(row(page, 'Regulars 10%')).toBeVisible();
	await context.close();
});

test('list pages fit a 360px phone', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await signIn(page);
	for (const path of ['/settings/payment-types', '/settings/discounts']) {
		await page.goto(path);
		await page.waitForLoadState('networkidle');
		const wide = await page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth
		);
		expect(wide).toBe(false);
		const first = page.locator('a.item').first();
		expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		expect((await page.locator('a.addrow').boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
});
