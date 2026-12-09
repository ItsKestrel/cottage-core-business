import { expect, test, type Browser, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner.
// A page that is already open when its session ends must not keep working: the next page it
// opens and the next form it posts both go to sign-in.

test.describe.configure({ mode: 'serial' });

// The device that gets signed out, told apart on the Devices screen by its browser.
const VICTIM_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const VICTIM_LABEL = 'Firefox on Linux';

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/** Signs every Firefox session out from a second device, as an Admin would for a lost phone. */
async function signOutVictim(browser: Browser) {
	const ctx = await browser.newContext();
	const admin = await ctx.newPage();
	await signIn(admin);
	await admin.goto('/settings/devices');
	await admin.waitForLoadState('networkidle');
	const victims = admin.getByRole('listitem').filter({ hasText: VICTIM_LABEL });
	await expect(victims.first()).toBeVisible();
	while ((await victims.count()) > 0) {
		const before = await victims.count();
		await victims.first().getByRole('button', { name: 'Sign out' }).click();
		await expect(victims).toHaveCount(before - 1);
	}
	await ctx.close();
}

async function victim(browser: Browser) {
	const ctx = await browser.newContext({ userAgent: VICTIM_UA });
	const page = await ctx.newPage();
	await signIn(page);
	return { ctx, page };
}

test('session expiry mid-page: following a link goes to sign-in', async ({ browser }) => {
	const { ctx, page } = await victim(browser);
	// Opening the page renders its data on the server; hydrating reuses it without asking again.
	// (Links on the page may preload other pages through /api/load; those don't count.)
	const loads: string[] = [];
	page.on(
		'request',
		(r) =>
			void (
				r.url().includes('/api/load') &&
				r.url().includes('payment-types') &&
				loads.push(r.url())
			)
	);
	await page.goto('/settings/payment-types');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Payment types' })).toBeVisible();
	expect(loads).toEqual([]);

	await signOutVictim(browser);
	await page.getByRole('link', { name: '← Settings' }).click();
	await expect(page).toHaveURL(/\/login$/);
	await ctx.close();
});

test('session expiry mid-page: opening a backend page goes to sign-in', async ({ browser }) => {
	const { ctx, page } = await victim(browser);
	await page.goto('/settings');
	await page.waitForLoadState('networkidle');

	await signOutVictim(browser);
	// Payment types loads through /api/load: its answer is a redirect to sign-in.
	const load = page.waitForResponse((r) => r.url().includes('/api/load'));
	await page.getByRole('link', { name: /^Payment types/ }).click();
	const res = await load;
	// A client navigation is a data request.
	expect(new URL(res.url()).searchParams.get('data')).toBe('1');
	expect(await res.json()).toEqual({ type: 'redirect', status: 303, location: '/login' });
	await expect(page).toHaveURL(/\/login$/);
	await ctx.close();
});

test('session expiry mid-page: posting a form goes to sign-in and saves nothing', async ({
	browser
}) => {
	const { ctx, page } = await victim(browser);
	await page.goto('/settings/payment-types');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: '+ add payment type' }).click();
	const add = page.getByRole('dialog', { name: 'Add a payment type' });
	await add.getByLabel('Name', { exact: true }).fill('Expired Pay');

	await signOutVictim(browser);
	const post = page.waitForResponse((r) => r.url().includes('/api/action'));
	await add.getByRole('button', { name: 'Add', exact: true }).click();
	expect(await (await post).json()).toEqual({ type: 'redirect', status: 303, location: '/login' });
	await expect(page).toHaveURL(/\/login$/);
	await ctx.close();

	const check = await browser.newContext();
	const owner = await check.newPage();
	await signIn(owner);
	await owner.goto('/settings/payment-types');
	await expect(owner.getByRole('heading', { name: 'Payment types' })).toBeVisible();
	await expect(owner.getByText('Expired Pay')).toHaveCount(0);
	await check.close();
});
