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
	// SvelteKit answers a data request's redirect with a JSON redirect body, not a 303.
	const body = await res.text();
	expect(JSON.parse(body)).toMatchObject({ type: 'redirect', location: '/unlock' });
	expect(body).not.toContain('"nodes"');
});

test('a helper cannot open Make pages or their keepalive', async ({ page }) => {
	await signIn(page, 'helper1', 'helper pass');
	const res = await page.request.get('/make/x', { maxRedirects: 0 });
	expect(res.status()).toBe(403);
	const ping = await page.request.post('/make/keepalive', { maxRedirects: 0 });
	expect(ping.status()).toBe(403);
	const photo = await page.request.get('/make/x/photo', { maxRedirects: 0 });
	expect(photo.status()).toBe(403);
});

test('a helper gets 403 on /sales, /reports/sales and /events', async ({ page }) => {
	await signIn(page, 'helper1', 'helper pass');
	for (const path of [
		'/sales',
		'/reports/sales',
		'/events',
		'/sales/__data.json',
		'/events/__data.json'
	]) {
		const res = await page.request.get(path, { maxRedirects: 0 });
		expect(res.status(), path).toBe(403);
	}
});

test('Selling mode keeps an owner on /sell until the PIN is given', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/sell');
	await expect(page).toHaveURL(/\/sell$/);

	await page.goto('/settings');
	await expect(page).toHaveURL(/\/sell\/exit\?to=%2Fsettings$/);
	// The server enforces it for data requests too, not just the screen.
	const data = await page.request.get('/__data.json', { maxRedirects: 0 });
	expect(JSON.parse(await data.text())).toMatchObject({
		type: 'redirect',
		location: '/sell/exit?to=%2F'
	});

	await page.getByLabel('PIN').fill('0000');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page.getByRole('alert')).toContainText('4 tries left');
	await expect(page).toHaveURL(/\/sell\/exit\?to=%2Fsettings$/);

	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/settings$/);
	await page.goto('/');
	await expect(page).toHaveURL(/\/$/);
});

test('the Exit button on /sell asks for the PIN and goes Home', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/sell');
	await page.getByRole('link', { name: 'Exit' }).click();
	await expect(page).toHaveURL(/\/sell\/exit$/);
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole('link', { name: 'New sale' })).toBeVisible();
});
