import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

test('first run: setup creates the owner and lands on Home', async ({ page }) => {
	await page.goto('/');
	await expect(page).toHaveURL(/\/setup$/);
	await page.getByLabel('Business name').fill('Test Bakery');
	await page.getByLabel('Your name').fill('Owner');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByLabel('PIN (4 to 6 digits)').fill('1234');
	await page.getByRole('button', { name: 'Create account' }).click();

	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('text=Test Bakery >> visible=true').first()).toBeVisible();
	const main = page.getByRole('main');
	for (const name of ['New sale', 'Add expense', 'Make', 'Package', 'New order']) {
		await expect(main.getByRole('link', { name, exact: true })).toBeVisible();
	}
	await expect(page.getByText('Net').locator('..')).toContainText('$0.00');
});

test('setup is closed once an owner exists', async ({ page }) => {
	await page.goto('/setup');
	await expect(page).toHaveURL(/\/login$/);
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/setup');
	await expect(page).toHaveURL(/\/$/);
});

test('a username typed before the sign-in page finishes loading is kept', async ({ page }) => {
	// Hold the page's scripts back so the typing lands before hydration.
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/login', { waitUntil: 'domcontentloaded' });
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	release();
	await page.waitForLoadState('networkidle');
	await page.unroute('**/_app/**/*.js');

	await expect(page.getByLabel('Username')).toHaveValue('Owner');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('helper: create, sign in, set PIN, forbidden from settings', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings/users');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: '+ add user' }).click();
	const add = page.getByRole('dialog', { name: 'Add a user' });
	await add.getByLabel('Username').fill('helper1');
	await add.getByLabel('Display name').fill('Helper One');
	await add.getByLabel('Password', { exact: true }).fill('helper pass');
	// Selling alone is ticked at first
	await expect(add.getByRole('checkbox', { name: /^Selling/ })).toBeChecked();
	await expect(add.getByRole('checkbox', { name: /^Admin/ })).not.toBeChecked();
	await add.getByRole('button', { name: 'Add user' }).click();
	await expect(add).toHaveCount(0);
	await expect(page.getByRole('link', { name: /^Helper One/ })).toBeVisible();

	await page.getByRole('button', { name: 'Sign out', exact: true }).click();
	await expect(page).toHaveURL(/\/login$/);

	await signIn(page, 'helper1', 'helper pass');
	await expect(page).toHaveURL(/\/account\/pin$/);
	await page.getByLabel('New PIN').fill('5678');
	await page.getByLabel('Confirm PIN').fill('5678');
	await page.getByRole('button', { name: 'Save PIN' }).click();
	await expect(page).toHaveURL(/\/sell$/);

	const response = await page.goto('/settings');
	expect(response?.status()).toBe(403);
	await expect(page.getByRole('heading', { name: "You don't have access to this" })).toBeVisible();
	await expect(page.getByRole('link', { name: '← Selling' })).toBeVisible();
});

test('lock screen survives Back, PIN unlocks', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await expect(page).toHaveURL(/\/$/);
	await page.getByRole('button', { name: 'Lock' }).click();
	await expect(page).toHaveURL(/\/unlock$/);

	await page.goBack();
	await expect(page).toHaveURL(/\/unlock$/);
	await expect(page.getByRole('link', { name: 'New sale' })).toHaveCount(0);

	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole('link', { name: 'New sale' })).toBeVisible();
});

test('five wrong PINs force a password sign-in', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('button', { name: 'Lock' }).click();
	await expect(page).toHaveURL(/\/unlock$/);
	for (let attempt = 1; attempt <= 5; attempt++) {
		await page.getByLabel('PIN').fill('0000');
		await Promise.all([
			page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/unlock')),
			page.getByRole('button', { name: 'Unlock' }).click()
		]);
		if (attempt < 5) {
			await expect(page.getByRole('alert')).toContainText(
				`${5 - attempt} ${5 - attempt === 1 ? 'try' : 'tries'} left`
			);
			await expect(page).toHaveURL(/\/unlock$/);
		}
	}
	await expect(page).toHaveURL(/\/login\?reason=pin$/);
	await expect(page.getByText('Too many wrong PINs')).toBeVisible();

	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
});

test('two devices: one signs the other out', async ({ browser }) => {
	const ctxA = await browser.newContext();
	const ctxB = await browser.newContext();
	const a = await ctxA.newPage();
	const b = await ctxB.newPage();
	await signIn(a, 'Owner', 'correct horse');
	await expect(a).toHaveURL(/\/$/);
	await signIn(b, 'Owner', 'correct horse');
	await expect(b).toHaveURL(/\/$/);

	await a.goto('/settings/devices');
	await expect(a.getByText('This device')).toBeVisible();
	const others = a.getByRole('listitem').filter({ hasNotText: 'This device' });
	await expect(others.first()).toBeVisible();
	while ((await others.count()) > 0) {
		const before = await others.count();
		await others.first().getByRole('button', { name: 'Sign out' }).click();
		await expect(others).toHaveCount(before - 1);
	}

	await b.goto('/');
	await expect(b).toHaveURL(/\/login$/);
	await ctxA.close();
	await ctxB.close();
});

test('invalid session cookie is cleared and redirects to login', async ({ page, context }) => {
	await context.addCookies([{ name: 'session', value: 'garbage', url: 'http://localhost:4173' }]);
	const res = await page.request.get('/', { maxRedirects: 0 });
	expect(res.status()).toBe(303);
	expect(res.headers()['location']).toMatch(/\/login$/);
	const setCookie = res.headers()['set-cookie'];
	expect(setCookie).toMatch(/(^|\n)session=;/);
	const expires = /Expires=([^;\n]+)/i.exec(setCookie)?.[1];
	expect(
		/Max-Age=0/i.test(setCookie) || (expires && new Date(expires).getTime() < Date.now())
	).toBe(true);

	await page.goto('/');
	await expect(page).toHaveURL(/\/login$/);
	const cookies = await context.cookies('http://localhost:4173');
	expect(cookies.find((c) => c.name === 'session')).toBeUndefined();
});

test('idle lock fires after the configured minutes', async ({ page, browser }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings/security?edit=locks');
	const locks = page.getByRole('region', { name: 'Auto-lock' });
	await locks.getByLabel('Auto-lock after (minutes)').fill('1');
	await locks.getByRole('button', { name: 'Save' }).click();
	await expect(locks.getByText('Saved.')).toBeVisible();

	try {
		await page.clock.install();
		await page.goto('/');
		await expect(page.getByRole('link', { name: 'New sale' })).toBeVisible();
		await page.clock.fastForward('01:05');
		await expect(page).toHaveURL(/\/unlock$/);

		// Put auto-lock back to its default so later tests are unaffected.
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Unlock' }).click();
		await expect(page).toHaveURL(/\/$/);
		// The Open Food Facts box keeps its state, then goes back off for later specs.
		await page.goto('/settings/expenses?edit=barcodes');
		const barcodes = page.getByRole('region', { name: 'Barcode lookup' });
		const lookup = barcodes.getByLabel('Suggest names for unknown barcodes (Open Food Facts)');
		await expect(lookup).not.toBeChecked();
		await lookup.check();
		await barcodes.getByRole('button', { name: 'Save' }).click();
		await expect(barcodes.getByText('Saved.')).toBeVisible();
		await page.goto('/settings/expenses?edit=barcodes');
		await expect(lookup).toBeChecked();
		await lookup.uncheck();
		await barcodes.getByRole('button', { name: 'Save' }).click();
		await expect(barcodes.getByText('Saved.')).toBeVisible();
		await page.goto('/settings/expenses?edit=barcodes');
		await expect(lookup).not.toBeChecked();
		await page.goto('/settings/security?edit=locks');
		const locks5 = page.getByRole('region', { name: 'Auto-lock' });
		await locks5.getByLabel('Auto-lock after (minutes)').fill('5');
		await locks5.getByRole('button', { name: 'Save' }).click();
		await expect(locks5.getByText('Saved.')).toBeVisible();
	} finally {
		// Whatever happened, put the defaults back from a fresh sign-in (this page may be locked).
		const fresh = await browser.newPage();
		try {
			await signIn(fresh, 'Owner', 'correct horse');
			await fresh.goto('/settings/expenses?edit=barcodes');
			const fb = fresh.getByRole('region', { name: 'Barcode lookup' });
			await fb.getByLabel('Suggest names for unknown barcodes (Open Food Facts)').uncheck();
			await fb.getByRole('button', { name: 'Save' }).click();
			await expect(fb.getByText('Saved.')).toBeVisible();
			await fresh.goto('/settings/security?edit=locks');
			const fl = fresh.getByRole('region', { name: 'Auto-lock' });
			await fl.getByLabel('Auto-lock after (minutes)').fill('5');
			await fl.getByRole('button', { name: 'Save' }).click();
			await expect(fl.getByText('Saved.')).toBeVisible();
		} finally {
			await fresh.close();
		}
	}
});

test('saving a settings card keeps every field filled in', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	// Open Settings from the sidebar, the way a person does (client-side navigation).
	await page.locator('aside.sidebar').getByRole('link', { name: 'Settings' }).click();
	await expect(page).toHaveURL(/\/settings$/);
	await page.getByRole('link', { name: /^Auto-lock/ }).click();
	await expect(page).toHaveURL(/\/settings\/security$/);

	const locks = page.getByRole('region', { name: 'Auto-lock' });
	await locks.getByRole('link', { name: 'Edit' }).click();
	await locks.getByLabel('Auto-lock after (minutes)').fill('7');
	await locks.getByLabel('Baking view auto-lock (minutes, 0 = never)').fill('90');
	await locks.getByRole('button', { name: 'Save' }).click();
	await expect(locks.getByText('Saved.')).toBeVisible();

	// The saved values show, also after a reload and when the card is opened again.
	await page.reload();
	await expect(locks).toContainText('7');
	await expect(locks).toContainText('90');
	await page.goto('/settings/security?edit=locks');
	await expect(locks.getByLabel('Auto-lock after (minutes)')).toHaveValue('7');
	await expect(locks.getByLabel('Baking view auto-lock (minutes, 0 = never)')).toHaveValue('90');

	// Another card's save leaves these alone.
	await page.goto('/settings/money?edit=cost');
	const cost = page.getByRole('region', { name: 'Cost and margin' });
	await cost.getByLabel('Margin warning below (%)').fill('25');
	await cost.getByRole('button', { name: 'Save' }).click();
	await expect(cost.getByText('Saved.')).toBeVisible();
	await page.goto('/settings/security?edit=locks');
	await expect(locks.getByLabel('Auto-lock after (minutes)')).toHaveValue('7');

	await page.goto('/settings/business?edit=business');
	const biz = page.getByRole('region').first();
	await expect(biz.getByLabel('Business name')).toHaveValue('Test Bakery');
	await expect(biz.getByLabel('Currency')).toHaveValue('USD');
	await expect(biz.getByLabel('Time zone')).not.toHaveValue('');

	// Put the defaults back.
	await page.goto('/settings/security?edit=locks');
	await locks.getByLabel('Auto-lock after (minutes)').fill('5');
	await locks.getByLabel('Baking view auto-lock (minutes, 0 = never)').fill('60');
	await locks.getByRole('button', { name: 'Save' }).click();
	await expect(locks.getByText('Saved.')).toBeVisible();
	await page.goto('/settings/money?edit=cost');
	await cost.getByLabel('Margin warning below (%)').fill('30');
	await cost.getByRole('button', { name: 'Save' }).click();
	await expect(cost.getByText('Saved.')).toBeVisible();
});

test('an owner adds a saved discount and sees it listed', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings/discounts');
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('heading', { name: 'Saved discounts' })).toBeVisible();
	await page.getByRole('link', { name: '+ add discount' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add a saved discount' });
	await sheet.getByLabel('Name', { exact: true }).fill('Regulars 10%');
	await sheet.getByLabel('Amount (10% or $2.00)').fill('10%');
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole('link', { name: /^Regulars 10% 10%/ })).toBeVisible();
});

test("the browser tab uses the app's own icon, and only that one", async ({ page }) => {
	await page.goto('/login');
	const icons = page.locator('link[rel="icon"]');
	await expect(icons).toHaveCount(1);
	await expect(icons).toHaveAttribute('href', /\/icons\/icon-192\.png$/);
});
