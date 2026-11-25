import { expect, test } from '@playwright/test';

test('phone layout: bottom tabs, no sidebar', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const tabs = page.getByRole('navigation', { name: 'Tabs' });
	await expect(tabs).toBeVisible();
	for (const name of ['Home', 'Checkout', 'Orders', 'More']) {
		await expect(tabs.getByRole('link', { name })).toBeVisible();
	}
	await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
	await expect(page.getByRole('banner')).toContainText('Test Bakery');
});

test('phone layout: inventory pages do not scroll sideways', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	for (const url of ['/inventory', '/inventory/count']) {
		await page.goto(url);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
	}
});

test('phone layout: inline text links are at least 44px tall', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const tall = async (name: string | RegExp) => {
		const box = await page.getByRole('link', { name, exact: true }).first().boundingBox();
		expect(box, `${name} is visible`).not.toBeNull();
		expect(box!.height, `${name} tap target`).toBeGreaterThanOrEqual(44);
	};
	await page.goto('/inventory/new');
	await tall('Cancel');
	await page.goto('/inventory/count');
	await tall(/^Back to inventory$/i);
	await page.goto('/inventory');
	await page.locator('ul.items a.name').first().click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await tall(/^Back to inventory$/i);
	await page.goto('/inventory/import');
	await tall('Cancel');
	await page.getByLabel('Or paste it here').fill('name,package size,unit,cost\nRye,1,lb,2');
	await page.getByRole('button', { name: 'Preview' }).click();
	await tall('Start over');
});
