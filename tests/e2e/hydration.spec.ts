import { expect, test } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner.
test('a form sent before the page is ready is ignored, and saves once it is', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	// Hold the page's scripts back, as on a slow connection.
	let open!: () => void;
	const gate = new Promise<void>((r) => (open = r));
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		await gate;
		await route.continue();
	});
	await page.goto('/settings/money?edit=cost', { waitUntil: 'domcontentloaded' });
	const cost = page.getByRole('region', { name: 'Cost and margin' });
	const margin = cost.getByLabel('Margin warning below (%)');
	await expect(margin).toBeVisible();
	const before = await margin.inputValue();
	await margin.fill('41');
	await cost.getByRole('button', { name: 'Save' }).click();
	await page.waitForTimeout(500);
	await expect(page.getByText('405')).toHaveCount(0);
	expect(new URL(page.url()).pathname).toBe('/settings/money');

	open();
	await expect(margin).toHaveValue('41');
	await page.waitForLoadState('networkidle');
	await page.goto('/settings/money?edit=cost');
	await expect(margin).toHaveValue(before);

	await margin.fill('41');
	await cost.getByRole('button', { name: 'Save' }).click();
	await expect(cost.getByText('Saved.')).toBeVisible();
	await page.goto('/settings/money?edit=cost');
	await expect(margin).toHaveValue('41');
	await margin.fill(before);
	await cost.getByRole('button', { name: 'Save' }).click();
	await expect(cost.getByText('Saved.')).toBeVisible();
});

test('opening another page with no signal shows the offline page', async ({ page, context }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	// The service worker in control, so a full page load with no signal gets the offline page.
	await page.goto('/inventory');
	await page.evaluate(() => navigator.serviceWorker.ready);
	if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	await expect(page.locator('html[data-hydrated]')).toBeAttached();

	await context.setOffline(true);
	try {
		await page
			.getByRole('navigation', { name: 'Main' })
			.getByRole('link', { name: 'Recipes' })
			.click();
		await expect(page).toHaveTitle('No connection');
		await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible();
		await expect(page.getByText('Internal Error')).toHaveCount(0);
		expect(new URL(page.url()).pathname).toBe('/recipes');
	} finally {
		await context.setOffline(false);
	}
});
