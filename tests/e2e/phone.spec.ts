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
