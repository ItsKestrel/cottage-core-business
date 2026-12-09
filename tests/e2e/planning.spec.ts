import { expect, test, type Page, type Request } from '@playwright/test';
import { editorReady } from './editor';
import { addStockByHand, expectStock } from './stock';

// Runs after orders.spec.ts and before selling*.spec.ts (alphabetical, one worker), on the same
// data. Its products are named "Pl …" and it records no sales. Its events are dated 10 days
// ahead, so the selling specs never see them as today's, and are archived at the end.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const toast = (page: Page) => page.getByRole('status').locator('.message');
const sheet = (page: Page) => page.getByRole('dialog');
const menu = (page: Page) => page.getByRole('region', { name: /^Menu/ });
const toMake = (page: Page) => page.getByRole('region', { name: /^To make/ });
const planReady = (page: Page) =>
	expect(page.locator('.plan[data-hydrated="true"]')).toBeAttached();
const noSideScroll = (page: Page) =>
	expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
		.toBeLessThanOrEqual(0);

function daysAhead(n: number) {
	const d = new Date(Date.now() + n * 24 * 60 * 60 * 1000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A one-stage recipe that bakes `yieldCount` cookies a batch, made once from scratch. */
async function bakeCookies(page: Page, name: string, yieldCount: string): Promise<string> {
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill(name);
	await page.getByLabel('Makes how many (yield)').fill(yieldCount);
	await page
		.getByRole('group', { name: 'Stages' })
		.getByRole('button', { name: /^1 Make · finished$/ })
		.click();
	const settings = page.getByRole('dialog', { name: /^Stage \d+ settings$/ });
	await settings.getByLabel('Name', { exact: true }).fill('Bake');
	await settings.getByLabel('Counted in').selectOption({ label: 'Items' });
	await settings.getByLabel('Item name').fill('cookie');
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	const recipeId = page.url().split('/').pop()!;

	await page.goto('/make');
	await page.getByRole('link', { name, exact: true }).click();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	await sheet(page).getByLabel('Batches').fill('1');
	await sheet(page).getByRole('button', { name: 'Continue' }).click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: `Finish - store ${name}` }).click();
	await expect(sheet(page).getByLabel('How many?')).toHaveValue(yieldCount);
	await sheet(page).getByRole('radio', { name: 'Pantry' }).check();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText(`Stored ${yieldCount} cookies ${name}`);
	return recipeId;
}

async function newProduct(page: Page, name: string): Promise<string> {
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill('3.00');
	return name;
}

async function saveProduct(page: Page): Promise<string> {
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	const id = page.url().split('/').pop()!;
	products.push(id);
	return id;
}

async function newEvent(page: Page, name: string): Promise<string> {
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByLabel('Date')).not.toHaveValue('');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Date').fill(daysAhead(10));
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const url = page.url();
	events.push(new URL(url).pathname);
	return url;
}

/** Adds a product through the "+ add product" row. */
async function addProduct(page: Page, name: string) {
	await menu(page).getByText('+ add product').click();
	await menu(page).getByLabel('Find a product').fill(name);
	await menu(page)
		.getByRole('button', { name: `Add ${name}`, exact: true })
		.click();
	await expect(menu(page).getByLabel(`Bring ${name}`, { exact: true })).toBeVisible();
}

const events: string[] = [];
const products: string[] = [];
let recipeId = '';
let planUrl = '';

test('set up Pl cookies and a few more products', async ({ page }) => {
	test.setTimeout(120_000);
	await signIn(page);
	// 12 cookies made a batch, 12 on hand unpackaged.
	recipeId = await bakeCookies(page, 'Pl cookies', '12');
	await newProduct(page, 'Pl cookie');
	const contents = page.getByRole('region', { name: 'Contents' });
	await contents.getByRole('button', { name: 'Add contents line' }).click();
	await contents.getByRole('combobox', { name: 'Contents item' }).fill('Pl cookies');
	await contents.getByRole('option', { name: 'Pl cookies', exact: true }).click();
	await contents.getByLabel('Contents amount').fill('1');
	const id = await saveProduct(page);
	// 4 packaged.
	await page.goto(`/products/${id}?tab=stock`);
	await addStockByHand(page, '4', '1.00');
	await expectStock(page, 4, 0);
	for (const n of ['Pl a', 'Pl b', 'Pl c', 'Pl d', 'Pl e']) {
		await newProduct(page, n);
		await saveProduct(page);
	}
});

test('plan from scratch: add a product, step and type Bring', async ({ page }) => {
	await signIn(page);
	planUrl = await newEvent(page, 'Pl Saturday market');
	await planReady(page);
	await expect(page.getByRole('link', { name: 'Plan', exact: true })).toHaveAttribute(
		'aria-current',
		'page'
	);
	// Nothing sold here before, so there is nothing to copy.
	await expect(page.getByRole('button', { name: "Copy last time's amounts" })).toHaveCount(0);

	await addProduct(page, 'Pl cookie');
	const bring = menu(page).getByLabel('Bring Pl cookie', { exact: true });
	await expect(bring).toHaveValue('0');
	const plus = menu(page).getByRole('button', { name: 'One more Pl cookie' });
	for (const n of ['1', '2', '3']) {
		await plus.click();
		await expect(bring).toHaveValue(n);
	}
	await expect(menu(page).getByRole('heading')).toContainText('Menu · 1 product · 3 items');
	await bring.fill('36');
	await bring.press('Enter');
	await expect(menu(page).getByRole('heading')).toContainText('Menu · 1 product · 36 items');
	await page.reload();
	await expect(menu(page).getByLabel('Bring Pl cookie', { exact: true })).toHaveValue('36');
});

test('rapid + taps save in order: the last one wins', async ({ page }) => {
	await signIn(page);
	await page.goto(planUrl);
	await planReady(page);
	const bring = menu(page).getByLabel('Bring Pl cookie', { exact: true });
	await expect(bring).toHaveValue('36');
	// One save in flight per row: count overlapping setQty posts.
	let open = 0;
	let most = 0;
	const isSave = (r: Request) =>
		r.method() === 'POST' && decodeURIComponent(r.url()).includes('/setQty');
	page.on('request', (r) => {
		if (isSave(r)) most = Math.max(most, ++open);
	});
	const done = (r: Request) => {
		if (isSave(r)) open--;
	};
	page.on('requestfinished', done);
	page.on('requestfailed', done);
	const plus = menu(page).getByRole('button', { name: 'One more Pl cookie' });
	// Five taps in one go, without waiting between them.
	await plus.evaluate((b: HTMLButtonElement) => {
		for (let i = 0; i < 5; i++) b.click();
	});
	await expect(bring).toHaveValue('41');
	await expect(menu(page).getByRole('heading')).toContainText('Menu · 1 product · 41 items');
	await page.waitForLoadState('networkidle');
	expect(most).toBe(1);
	await page.reload();
	await expect(menu(page).getByLabel('Bring Pl cookie', { exact: true })).toHaveValue('41');
	// Back to 36 for the tests that follow.
	await planReady(page);
	await menu(page).getByLabel('Bring Pl cookie', { exact: true }).fill('36');
	await menu(page).getByLabel('Bring Pl cookie', { exact: true }).press('Enter');
	await expect(menu(page).getByRole('heading')).toContainText('Menu · 1 product · 36 items');
	await page.waitForLoadState('networkidle');
});

test("what's short and To make link to Make and Package", async ({ page }) => {
	await signIn(page);
	await page.goto(planUrl);
	await planReady(page);
	const row = menu(page).getByRole('row').filter({ hasText: 'Pl cookie' });
	// 4 packaged free, 32 short; 12 made, not packaged.
	await expect(row.getByRole('cell').nth(2)).toHaveText('4');
	await expect(row.getByRole('cell').nth(3)).toHaveText('about 12');
	await expect(row.getByRole('cell').nth(4)).toHaveText('—');
	await expect(row.getByRole('cell').nth(5)).toHaveText('32');

	const card = toMake(page);
	await expect(card).toContainText('32 short · about 12 made, not packaged');
	const back = encodeURIComponent(new URL(planUrl).pathname + '?tab=plan');
	await expect(card.getByRole('link', { name: 'Make 2 batches' })).toHaveAttribute(
		'href',
		`/make/${recipeId}/session?from=scratch&batches=2&back=${back}`
	);
	await card.getByRole('link', { name: 'Package 12' }).click();
	await expect(page).toHaveURL(/\/package\?product=[0-9a-f-]{36}&packs=12&back=/);
	await expect(page.locator('.pack[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByLabel('How many packs?')).toHaveValue('12');
	await expect(page.getByRole('link', { name: /Pl Saturday market/ })).toHaveAttribute(
		'href',
		new URL(planUrl).pathname + '?tab=plan'
	);
});

test('on a phone: 5 rows then "N more…", 44px steppers, no sideways scroll', async ({ page }) => {
	await signIn(page);
	await page.goto(planUrl);
	await planReady(page);
	for (const n of ['Pl a', 'Pl b', 'Pl c', 'Pl d', 'Pl e']) {
		await addProduct(page, n);
		await menu(page)
			.getByRole('button', { name: `One more ${n}`, exact: true })
			.click();
		await expect(menu(page).getByLabel(`Bring ${n}`, { exact: true })).toHaveValue('1');
	}
	await expect(menu(page).getByRole('heading')).toContainText('Menu · 6 products · 41 items');

	await page.setViewportSize({ width: 360, height: 800 });
	await page.reload();
	await planReady(page);
	await noSideScroll(page);
	const minus = menu(page).getByRole('button', { name: 'One fewer Pl cookie' });
	const box = await minus.boundingBox();
	expect(box!.width).toBeGreaterThanOrEqual(44);
	expect(box!.height).toBeGreaterThanOrEqual(44);
	const plusBox = await menu(page)
		.getByRole('button', { name: 'One more Pl cookie' })
		.boundingBox();
	expect(plusBox!.height).toBeGreaterThanOrEqual(44);
	await expect(menu(page).getByText('free 4', { exact: true })).toBeVisible();
	await expect(menu(page).getByLabel('Bring Pl d', { exact: true })).toBeVisible();
	await expect(menu(page).getByLabel('Bring Pl e', { exact: true })).toBeHidden();
	await menu(page).getByRole('button', { name: '1 more…' }).click();
	await expect(menu(page).getByLabel('Bring Pl e', { exact: true })).toBeVisible();
	await noSideScroll(page);
});

test.afterAll(async ({ browser }) => {
	const page = await browser.newPage();
	try {
		await signIn(page);
		for (const url of events) {
			await page.goto(url);
			await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
			await page.getByLabel('More actions').click();
			await page.getByRole('button', { name: 'Archive event' }).click();
			await expect(page).toHaveURL(/\/calendar$/);
		}
		// The "Pl …" products too, so later specs never see them.
		for (const id of products) {
			await page.goto(`/products/${id}/edit`);
			await page.getByRole('button', { name: 'Archive', exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`/products/${id}$`));
		}
	} finally {
		await page.close();
	}
});
