import { expect, test } from '@playwright/test';
import { editorReady } from './editor';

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

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Sugar', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	const itemUrl = new URL(page.url()).pathname;

	for (const url of ['/inventory', '/inventory/count', itemUrl]) {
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

test('phone layout: expense pages fit and every control is at least 44px tall', async ({
	page
}) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (url: string) => {
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main button, main input:not([type="hidden"]), main select, main textarea'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(
					({ el, h }) => `${el.tagName} ${el.getAttribute('name') ?? el.textContent?.trim()}: ${h}`
				)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await page.goto('/expenses');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await check('/expenses');

	await page.goto('/settings/categories');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await check('/settings/categories');

	await page.goto('/expenses/new');
	await expect(page.getByRole('button', { name: 'Scan items' })).toBeVisible();
	await check('/expenses/new');
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await page.getByRole('button', { name: 'Add other' }).click();
	await expect(page.getByRole('group', { name: /Other 2/ })).toBeVisible();
	expect(await page.locator('main input, main select, main button').count()).toBeGreaterThan(10);
	await check('/expenses/new');

	// An item page has a barcode scanner per package.
	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Sugar', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByLabel('Add barcode to 4 lb')).toBeVisible();
	expect(await page.getByRole('button', { name: 'Scan' }).count()).toBeGreaterThan(1);
	await check(new URL(page.url()).pathname);
});

test('phone layout: recipe, product and baking pages fit and controls are tall enough', async ({
	page
}) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (url: string, go = true) => {
		if (go) await page.goto(url);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main button, main input:not([type="hidden"]), main select, main textarea, main a.btn, main a.textlink'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(
					({ el, h }) => `${el.tagName} ${el.getAttribute('name') ?? el.textContent?.trim()}: ${h}`
				)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await check('/recipes');
	await page.getByRole('link', { name: /^Chocolate chip cookies/ }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	const recipeUrl = new URL(page.url()).pathname;
	await check(recipeUrl);
	await check(`${recipeUrl}/edit`);

	// With the Item suggestion list open, the page still fits.
	const first = page.getByRole('group', { name: 'Ingredient 1', exact: true });
	const item = first.getByRole('combobox', { name: 'Item', exact: true });
	// Typed before hydration the text is kept but no list opens, so wait until the page is live.
	await editorReady(page);
	await item.fill('');
	await item.pressSequentially('Su');
	await expect(item).toHaveAttribute('aria-expanded', 'true');
	await expect(first.getByRole('listbox')).toBeVisible();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
		'edit page with the item list open scrolls horizontally'
	).toBe(true);
	await item.press('Escape');

	// Grouped view fits too, then back to List.
	const views = page.getByRole('group', { name: 'Ingredients view' });
	await views.getByRole('button', { name: 'Grouped', exact: true }).click();
	await expect(page.getByRole('group', { name: 'During baking', exact: true })).toBeVisible();
	await check(`${recipeUrl}/edit (grouped)`, false);
	await views.getByRole('button', { name: 'List', exact: true }).click();
	await expect(page.getByRole('group', { name: 'During baking', exact: true })).toHaveCount(0);

	// The new page, in both views, with a packaging and an extra row and their add rows.
	await check('/recipes/new');
	await editorReady(page);
	await expect(page.getByRole('button', { name: 'Add ingredient', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Add packaging' }).click();
	await page.getByRole('button', { name: 'Add extra' }).click();
	await page.getByLabel('Makes product').selectOption({ label: 'New product...' });
	await check('/recipes/new (rows)', false);
	await views.getByRole('button', { name: 'Grouped', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Add ingredient to During baking' })).toBeVisible();
	await check('/recipes/new (grouped)', false);
	await views.getByRole('button', { name: 'List', exact: true }).click();

	// A long product name on the meta line still fits.
	const long = 'Extra large double chocolate chunk cookie';
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Long product bars');
	await page.getByLabel('Makes how many (yield)').fill('12');
	await page.getByLabel('Makes product').selectOption({ label: 'New product...' });
	await page.getByLabel('Product name').fill(long);
	await page.getByLabel('Price').fill('2.00');
	const line = page.getByRole('group', { name: 'Ingredient 1', exact: true });
	await line.getByLabel('Amount').fill('100');
	await line.getByRole('combobox', { name: 'Item', exact: true }).fill('Sugar');
	await line.getByRole('combobox', { name: 'Item', exact: true }).press('Tab');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await check(`${new URL(page.url()).pathname}/edit`);
	await expect(page.getByLabel('Makes product').locator('option:checked')).toHaveText(
		`${long} ($2.00)`
	);

	await check('/products');
	await check(`${recipeUrl.replace('/recipes/', '/bake/')}?batches=1`);
	const fontSize = await page.evaluate(() =>
		parseFloat(getComputedStyle(document.querySelector('main.bake')!).fontSize)
	);
	expect(fontSize, 'baking view text size').toBeGreaterThanOrEqual(20);
});

test('phone layout: prep pages fit and controls are tall enough', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (url: string) => {
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main button, main input:not([type="hidden"]):not([type="checkbox"]), main select, main a.btn, main a.textlink'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(
					({ el, h }) => `${el.tagName} ${el.getAttribute('name') ?? el.textContent?.trim()}: ${h}`
				)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await page.goto('/prep');
	await check('/prep');
	await page.goto('/prep/new');
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	await check('/prep/new');
	const rows = await page
		.locator('.sheet .check')
		.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
	expect(Math.min(...rows), 'sheet row height').toBeGreaterThanOrEqual(44);
	await page.goto('/prep');
	await page.locator('ul.kits li a').first().click();
	await expect(page).toHaveURL(/\/prep\/[0-9a-f-]{36}$/);
	await check('a kit page');
});

test('phone layout: batch pages fit and controls are tall enough', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (url: string) => {
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main button, main input:not([type="hidden"]):not([type="checkbox"]), main select, main a.btn, main a.textlink, main .check'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(
					({ el, h }) => `${el.tagName} ${el.getAttribute('name') ?? el.textContent?.trim()}: ${h}`
				)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await page.goto('/batches?voided=1');
	await check('/batches');
	await page.goto('/batches/new');
	await expect(page.locator('#batchform')).toHaveAttribute('data-hydrated', 'true');
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await check('/batches/new step 1');
	await page.getByRole('button', { name: 'Next' }).click();
	await expect(page.getByLabel('How many came out?')).toBeVisible();
	await check('/batches/new step 2');
	await page.goto('/batches?voided=1');
	await page.locator('ul.batches li a').first().click();
	await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/);
	await check('a batch page');
});
