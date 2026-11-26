import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('prep two batches of cookies and see them waiting', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('link', { name: 'Prep', exact: true }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Prep' })).toBeVisible();
	await page.getByRole('link', { name: 'New prep' }).click();
	await expect(page).toHaveURL(/\/prep\/new$/);
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');

	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	await page.getByLabel('Batches', { exact: true }).fill('2');
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	const sheet = page.getByRole('region', { name: 'Prep sheet' });
	await expect(sheet.getByRole('heading', { name: '1: Dry mix' })).toHaveCount(2);
	await expect(sheet.getByText('500 g Flour, all-purpose')).toHaveCount(2);

	// Typing slowly keeps every digit and the focus, and the sheet follows.
	const batches = page.getByLabel('Batches', { exact: true });
	await batches.fill('');
	await batches.pressSequentially('12', { delay: 700 });
	await expect(batches).toHaveValue('12');
	await expect(batches).toBeFocused();
	await expect(page.getByRole('heading', { name: 'Batch 12' })).toBeVisible();
	await expect(batches).toBeFocused();
	await batches.fill('2');
	await expect(page.getByRole('heading', { name: 'Batch 12' })).toHaveCount(0);

	await page.getByLabel('Combine batches into one set').check();
	await expect(page.getByRole('heading', { name: 'All 2 batches' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toHaveCount(0);
	// The URL keeps the form, so a reload keeps it too.
	await page.reload();
	await expect(page.getByLabel('Batches', { exact: true })).toHaveValue('2');
	await expect(page.getByLabel('Combine batches into one set')).toBeChecked();

	await page.getByLabel('Combine batches into one set').uncheck();
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark prepped' }).click();

	await expect(page.getByText('Prepped 2 kits')).toBeVisible();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(2);

	await page.goto('/');
	const box = page.getByRole('region', { name: 'Prepped and waiting' });
	await expect(box.getByText(/Chocolate chip cookies - 1 batch,/).first()).toBeVisible();
});

test('a leftover kit can be returned or tossed', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/prep/new');
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark prepped' }).click();
	await expect(page.getByText('Prepped 1 kit', { exact: true })).toBeVisible();
	await expect(page.locator('ul.kits li')).toHaveCount(3);

	await page.locator('ul.kits li a').first().click();
	await expect(page).toHaveURL(/\/prep\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('link', { name: 'Use in a batch' })).toBeVisible();
	await page.getByRole('button', { name: 'Void' }).click();
	await expect(page.getByRole('alert')).toContainText('Enter a reason');
	await page.getByRole('button', { name: 'Return to stock' }).click();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(2);

	await page.getByRole('link', { name: 'Done' }).click();
	await expect(page).toHaveURL(/\/prep\?done=1$/);
	await expect(page.locator('ul.kits li')).toHaveCount(1);
	await expect(page.locator('ul.kits li').first()).toContainText('Returned');
});

test('Enter before the page is live shows the sheet and prepares nothing', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/prep');
	const waiting = await page.locator('ul.kits li').count();
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/prep/new', { waitUntil: 'domcontentloaded' });
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	const batches = page.getByLabel('Batches', { exact: true });
	await batches.fill('2');
	await batches.press('Enter');
	await expect(page).toHaveURL(/\/prep\/new\?/);
	await expect(page).toHaveURL(/batches=2/);
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	release();
	await page.waitForLoadState('networkidle');
	await page.unroute('**/_app/**/*.js');
	await page.goto('/prep');
	await expect(page.locator('ul.kits li')).toHaveCount(waiting);
});
