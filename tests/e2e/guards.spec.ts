import { expect, test, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner and helper1.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('a helper cannot read settings data through __data.json', async ({ page }) => {
	await signIn(page, 'helper1', 'helper pass');
	const res = await page.request.get('/settings/__data.json', { maxRedirects: 0 });
	expect(res.status()).toBe(403);
	expect(await res.text()).not.toContain('Test Bakery');
});

test('a locked owner cannot read Home data through __data.json', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('button', { name: 'Lock' }).click();
	await expect(page).toHaveURL(/\/unlock$/);
	const res = await page.request.get('/__data.json', { maxRedirects: 0 });
	expect(res.status()).toBe(303);
	expect(res.headers()['location']).toMatch(/\/unlock$/);
	expect(await res.text()).not.toContain('"nodes"');
});
