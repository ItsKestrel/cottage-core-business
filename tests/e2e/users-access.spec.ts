import { expect, test, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (which creates Owner), and after the specs whose data later tasks reuse.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/** Owner adds a user with exactly these areas ticked (Selling is ticked at first). */
async function addUser(page: Page, username: string, areas: string[]) {
	await page.goto('/settings/users');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: '+ add user' }).click();
	const add = page.getByRole('dialog', { name: 'Add a user' });
	await add.getByLabel('Username').fill(username);
	await add.getByLabel('Display name').fill(username);
	await add.getByLabel('Password', { exact: true }).fill('access pass');
	await add.getByRole('checkbox', { name: /^Selling/ }).uncheck();
	for (const area of areas)
		await add.getByRole('checkbox', { name: new RegExp(`^${area}`) }).check();
	await add.getByRole('button', { name: 'Add user' }).click();
	await expect(add).toHaveCount(0);
	await expect(page.getByRole('link', { name: new RegExp(`^${username}`) })).toBeVisible();
	await page.getByRole('button', { name: 'Sign out', exact: true }).click();
	await expect(page).toHaveURL(/\/login$/);
}

async function setPin(page: Page, pin: string) {
	await expect(page).toHaveURL(/\/account\/pin$/);
	await page.getByLabel('New PIN').fill(pin);
	await page.getByLabel('Confirm PIN').fill(pin);
	await page.getByRole('button', { name: 'Save PIN' }).click();
	await expect(page).toHaveURL(/\/$/);
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' });

test('a user with Orders and Kitchen sees only those links', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addUser(page, 'cook1', ['Orders', 'Kitchen']);
	await signIn(page, 'cook1', 'access pass');
	await setPin(page, '2468');

	const menu = sidebar(page);
	for (const name of ['Orders', 'Recipes', 'Make', 'Package', 'Products'])
		await expect(menu.getByRole('link', { name: new RegExp(`^${name}(,|$)`) })).toBeVisible();
	for (const name of ['Expenses', 'Inventory', 'Reports', 'Settings'])
		await expect(menu.getByRole('link', { name, exact: true })).toHaveCount(0);
	// Home shows only what these areas allow
	const main = page.getByRole('main');
	await expect(main.getByRole('link', { name: 'Make', exact: true })).toBeVisible();
	await expect(main.getByRole('link', { name: 'New sale' })).toHaveCount(0);
	await expect(main.getByRole('heading', { name: 'Running low' })).toHaveCount(0);
});

test('a page outside their areas shows the no-access page, and a post gets 403', async ({
	page
}) => {
	await signIn(page, 'cook1', 'access pass');
	const response = await page.goto('/expenses');
	expect(response?.status()).toBe(403);
	await expect(page.getByRole('heading', { name: "You don't have access to this" })).toBeVisible();
	await expect(
		page.getByText('Expenses is part of Money. An Admin can give you access in Settings › Users.')
	).toBeVisible();
	await expect(page.getByRole('link', { name: '← Home' })).toBeVisible();

	const status = await page.evaluate(async () => {
		const res = await fetch('/expenses/new?/save', { method: 'POST', body: new FormData() });
		return res.status;
	});
	expect(status).toBe(403);
});

test('ticking Money for them gives access at once, without signing them out', async ({
	page,
	browser
}) => {
	await signIn(page, 'cook1', 'access pass');
	await page.goto('/expenses');
	await expect(page.getByRole('heading', { name: "You don't have access to this" })).toBeVisible();

	const owner = await (await browser.newContext()).newPage();
	await signIn(owner, 'Owner', 'correct horse');
	await owner.goto('/settings/users');
	await owner.waitForLoadState('networkidle');
	await owner.getByRole('link', { name: /^cook1/ }).click();
	const sheet = owner.getByRole('dialog');
	await sheet.getByRole('checkbox', { name: /^Money/ }).check();
	await sheet.getByRole('button', { name: 'Save' }).first().click();
	await expect(sheet.getByRole('checkbox', { name: /^Money/ })).toBeChecked();
	await owner.context().close();

	await page.reload();
	await expect(page.getByRole('heading', { name: 'Expenses' }).first()).toBeVisible();
	await expect(page).toHaveURL(/\/expenses$/);
});

test('phone: the tab bar has Home, Orders and More only', async ({ page }) => {
	await signIn(page, 'cook1', 'access pass');
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/');
	const tabs = page.getByRole('navigation', { name: 'Tabs' });
	await expect(tabs.getByRole('link')).toHaveText([/^Home/, /^Orders/, /^More/]);
	await expect(tabs.getByRole('link', { name: 'Checkout' })).toHaveCount(0);
});

test('a user with only Admin is told to use the menu', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await addUser(page, 'admin1', ['Admin']);
	await signIn(page, 'admin1', 'access pass');
	await setPin(page, '1357');
	await expect(page.getByText('Use the menu to open your areas.')).toBeVisible();
});

test('a Selling-only user opening a page with no area sees the no-access page', async ({
	page
}) => {
	await signIn(page, 'helper1', 'helper pass');
	const response = await page.goto('/more');
	expect(response?.status()).toBe(403);
	await expect(page.getByRole('heading', { name: "You don't have access to this" })).toBeVisible();
	await expect(page.getByRole('link', { name: '← Selling' })).toBeVisible();
});

// By now there are several users, so list rows show names. cook1's display name is "cook1".
test('records show who made them, and list rows show names', async ({ page }) => {
	await signIn(page, 'cook1', 'access pass');

	// A make session, which stores a lot
	await page.goto('/make');
	await page.getByRole('link', { name: 'Mk cookies', exact: true }).click();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	const batches = page.getByRole('dialog');
	await batches.getByLabel('Batches').fill('1');
	await batches.getByRole('button', { name: 'Continue' }).click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Stop here - store Mk cookies - Bulk dough' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('status').locator('.message')).toHaveText(
		'Stored 1 batch Mk cookies - Bulk dough'
	);

	// An order (saved with no items, with a warning)
	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Who Took');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: 'Next: When' }).click();
	const due = new Date(Date.now() + 24 * 60 * 60 * 1000);
	await page
		.getByLabel('Due date')
		.fill(
			`${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`
		);
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);

	// An expense (cook1 has Money from the test above)
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('7');
	await page.getByLabel('Category').selectOption({ label: 'Booth & event fees' });
	await page.getByLabel('Paid to').fill('Who Paid');
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByText('Added by cook1')).toBeVisible();
	await page.getByRole('button', { name: 'Sign out', exact: true }).click();

	// The Owner sees who did each
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/sessions');
	await page.getByRole('link', { name: 'Mk cookies' }).first().click();
	await expect(page.getByText('Made by cook1')).toBeVisible();
	await page
		.getByRole('link', { name: /Mk cookies - Bulk dough/ })
		.first()
		.click();
	await expect(page.getByText(/Made .+ by cook1/).first()).toBeVisible();
	// The lot sheet names who made it too.
	await page
		.getByRole('region', { name: 'Open lots' })
		.getByRole('link', { name: /by cook1/ })
		.first()
		.click();
	await expect(page.getByRole('dialog')).toContainText(/Made .+ by cook1/);

	await page.goto('/orders');
	await expect(page.getByRole('link', { name: /Who Took/ })).toContainText('cook1');
	await page.getByRole('link', { name: /Who Took/ }).click();
	await expect(page.getByText(/^Taken by cook1 on /)).toBeVisible();

	await page.goto('/expenses');
	await expect(page.getByRole('link', { name: /Who Paid/ })).toContainText('cook1');
});
