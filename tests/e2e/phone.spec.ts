import path from 'node:path';
import { expect, test } from '@playwright/test';
import { editorReady } from './editor';
import { addOther, itemRows, lineSheet } from './expense-lines';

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

test('inventory item page fits at 360px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Sugar', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await expect(page.getByRole('navigation', { name: 'Item' })).toBeVisible();
	await expect(page.getByRole('group', { name: 'On hand' })).toBeVisible();
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width, 'Overview scrolls horizontally').toBeLessThanOrEqual(360);
});

test('item tabs with a size-needed badge stay on screen at 360px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	// A volume package switched to weight without a weight needs a size, so the Packages tab
	// carries its badge.
	await page.goto('/inventory/new');
	await page.waitForLoadState('networkidle');
	await page.getByLabel('Name', { exact: true }).fill('Phone tab syrup');
	await page.getByLabel('Measured by').selectOption('volume');
	await page.locator('select[name="displayUnit"]').selectOption('cup');
	await page.getByText('+ Add a package barcode').click();
	await page.getByLabel('Barcode', { exact: true }).fill('071012010301');
	await page.getByLabel('Size', { exact: true }).fill('1');
	await expect(page.locator('select[name="packageUnit"]')).toHaveValue('cup');
	await page.getByRole('button', { name: 'Add item', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await page
		.getByRole('group', { name: 'Measured by' })
		.getByRole('button', { name: 'Weight' })
		.click();
	await page
		.getByRole('dialog', { name: 'Measure Phone tab syrup by weight?' })
		.getByRole('button', { name: 'Switch anyway' })
		.click();

	const tabs = page.getByRole('navigation', { name: 'Item' });
	const packages = tabs.getByRole('link', { name: /Packages/ });
	await expect(tabs.getByRole('img', { name: 'Needs a size' })).toBeVisible();
	const box = (await packages.boundingBox())!;
	expect(box.x + box.width).toBeLessThanOrEqual(360);
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width, 'the item page scrolls horizontally').toBeLessThanOrEqual(360);
});

test('add item fits at 360px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/inventory/new');
	await expect(page.getByRole('heading', { level: 1, name: 'Add item' })).toBeVisible();
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width, 'Add item scrolls horizontally').toBeLessThanOrEqual(360);
	const y = async (name: string) =>
		(await page.getByRole('heading', { name, exact: true }).boundingBox())!.y;
	const [item, stock, conversions] = [await y('Item'), await y('Stock'), await y('Conversions')];
	expect(item, 'Item above Stock').toBeLessThan(stock);
	expect(stock, 'Stock above Conversions').toBeLessThan(conversions);
});

test('a made item page fits at 360px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	// make.spec.ts leaves made items (Mk iced cookies and others) behind.
	await page.goto('/inventory?kind=made');
	await page.locator('ul.items a.name').first().click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	const tabs = page.getByRole('navigation', { name: 'Item' });
	await expect(tabs.getByRole('link', { name: 'Lots' })).toHaveAttribute('aria-current', 'page');
	await expect(tabs.getByRole('link', { name: 'History' })).toBeVisible();
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width, 'Lots tab scrolls horizontally').toBeLessThanOrEqual(360);
});

test('phone layout: Add item package card fields are at least 44px tall', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/inventory/new');
	await page.waitForLoadState('networkidle');
	await page.getByText('+ Add a package barcode').click();
	const card = page.locator('details.package');
	for (const control of [
		card.getByLabel('Barcode'),
		card.getByLabel('Size'),
		card.getByLabel('Package unit'),
		card.getByLabel('Label'),
		card.getByRole('button', { name: 'Scan', exact: true })
	]) {
		const box = await control.boundingBox();
		expect(box, 'control is visible').not.toBeNull();
		expect(box!.height).toBeGreaterThanOrEqual(44);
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
	await page.goto('/expenses?p=year&d=2026-01-01');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await check('/expenses?p=year');

	await page.goto('/settings/categories');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await check('/settings/categories');

	// Add expense at the narrowest phone width.
	const phoneSize = page.viewportSize()!;
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByRole('button', { name: '📷 Scan' })).toBeVisible();
	await check('/expenses/new');
	// Two rows, then a row's sheet open.
	await addOther(page, { description: 'Phone tape', category: 'Supplies', amount: '2.00' });
	await addOther(page, {
		description: 'A rather long description for a phone',
		category: 'Supplies',
		amount: '3.00'
	});
	await expect(itemRows(page)).toHaveCount(2);
	await check('/expenses/new');
	await itemRows(page).first().getByRole('button').click();
	await expect(lineSheet(page)).toBeVisible();
	expect(await page.locator('main input, main select, main button').count()).toBeGreaterThan(10);
	await check('/expenses/new');
	await page.setViewportSize(phoneSize);

	// An expense page, with its receipt below the lines, at 360px.
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Amount').fill('1234.56');
	await page.getByLabel('Paid to').fill('A long named phone supply store');
	await page.getByLabel('Paid to').blur();
	await addOther(page, {
		description: 'A rather long description for a phone',
		category: 'Supplies',
		amount: '1234.56'
	});
	await page
		.getByLabel(/^Receipt photo/)
		.setInputFiles(path.join(import.meta.dirname, 'fixtures', 'receipt.jpg'));
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('img', { name: 'Paper receipt' })).toBeVisible();
	await check('the expense page');
	// A four-figure Total stays on one line in its tile.
	const total = page.locator('.tile:has(.l:text-is("Total")) .v');
	await expect(total).toHaveText('$1,234.56');
	expect(
		await total.evaluate(
			(el) => el.getBoundingClientRect().height < 1.8 * parseFloat(getComputedStyle(el).fontSize)
		)
	).toBe(true);
	await page.getByRole('button', { name: 'Void', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Void this expense?' })).toBeVisible();
	await check('the expense page void sheet');
	await page.setViewportSize(phoneSize);

	// An item page has a barcode scanner per package.
	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Sugar', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[^/]+$/);
	await page
		.getByRole('navigation', { name: 'Item' })
		.getByRole('link', { name: 'Packages' })
		.click();
	await expect(page.getByLabel('Add barcode to 4 lb')).toBeVisible();
	expect(await page.getByRole('button', { name: 'Scan' }).count()).toBeGreaterThan(1);
	await check(new URL(page.url()).pathname);
});

test('phone layout: recipe, product and Make pages fit and controls are tall enough', async ({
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
	const byStage = page.getByRole('region', { name: 'Recipe by stage' });
	await views.getByRole('button', { name: 'Grouped', exact: true }).click();
	await expect(byStage).toBeVisible();
	await check(`${recipeUrl}/edit (grouped)`, false);
	await views.getByRole('button', { name: 'List', exact: true }).click();
	await expect(byStage).toHaveCount(0);

	// The new page, in both views, with an extra row, a step and their add rows.
	await check('/recipes/new');
	await editorReady(page);
	// The category select, and its Cancel after choosing a new category, are tall enough to tap.
	const category = page.getByLabel('Category', { exact: true });
	expect((await category.boundingBox())!.height, 'category select').toBeGreaterThanOrEqual(44);
	await category.selectOption({ label: '+ New category…' });
	await expect(page.getByLabel('New category name')).toBeVisible();
	const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
	expect((await cancel.boundingBox())!.height, 'category Cancel').toBeGreaterThanOrEqual(44);
	await check('/recipes/new (new category)', false);
	await cancel.click();
	await expect(category).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add ingredient', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Add extra' }).click();
	await page.getByRole('button', { name: 'Add step' }).click();
	await check('/recipes/new (rows)', false);
	// The stage settings, open from a stage chip, fit and are tall enough to tap.
	await page.getByRole('button', { name: '+ add stage' }).click();
	const settings = page.getByRole('dialog', { name: /^Stage \d+ settings$/ });
	await settings.getByRole('switch', { name: 'Stores something' }).check();
	await settings.getByLabel('Counted in').selectOption({ label: 'Weight' });
	await check('/recipes/new (stage settings)', false);
	await settings.getByRole('button', { name: 'Done' }).click();
	await views.getByRole('button', { name: 'Grouped', exact: true }).click();
	await expect(byStage).toBeVisible();
	await check('/recipes/new (grouped)', false);
	await views.getByRole('button', { name: 'List', exact: true }).click();

	// A long recipe name still fits.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page
		.getByLabel('Name', { exact: true })
		.fill('Long named extra large double chocolate bars');
	await page.getByLabel('Makes how many (yield)').fill('12');
	const line = page.getByRole('group', { name: 'Ingredient 1', exact: true });
	await line.getByLabel('Amount').fill('100');
	await line.getByRole('combobox', { name: 'Item', exact: true }).fill('Sugar');
	await line.getByRole('combobox', { name: 'Item', exact: true }).press('Tab');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await check(`${new URL(page.url()).pathname}/edit`);

	await check('/products');
	// Make pages: the picker, a starting screen, and a making session.
	const makeUrl = recipeUrl.replace('/recipes/', '/make/');
	await check('/make');
	await check(makeUrl);
	await check(`${makeUrl}/session?from=scratch&batches=1`);
	const fontSize = await page.evaluate(() =>
		parseFloat(getComputedStyle(document.querySelector('.making')!).fontSize)
	);
	expect(fontSize, 'making view text size').toBeGreaterThanOrEqual(20);
	// The stop sheet fits and its controls are tall enough too.
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: /^Finish - store/ }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await check(`${makeUrl}/session (stop sheet)`, false);
});

test('phone layout: Home quick actions wrap, and More lists the kitchen', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const main = page.getByRole('main');
	const actions = ['New sale', 'Add expense', 'Make', 'Package', 'New order'];
	const boxes = [];
	for (const name of actions) {
		const box = await main.getByRole('link', { name, exact: true }).boundingBox();
		expect(box, `${name} is visible`).not.toBeNull();
		expect(box!.height, `${name} tap target`).toBeGreaterThanOrEqual(44);
		boxes.push(box!);
	}
	// Five don't fit on one phone row, so they wrap onto more than one.
	expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBeGreaterThan(1);
	for (const name of ['In progress', 'Ready to package', 'Running low', 'Ready to sell'])
		await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
	const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	expect(fits, 'Home scrolls horizontally').toBe(true);
	const small = await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('main a')]
			.filter((el) => el.getClientRects().length > 0)
			.filter((el) => el.getBoundingClientRect().height < 44)
			.map((el) => el.textContent?.trim())
	);
	expect(small, 'Home links under 44px').toEqual([]);

	await page.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: 'More' }).click();
	await expect(page).toHaveURL(/\/more/);
	const kitchen = page.getByRole('heading', { name: 'Kitchen' }).locator('+ ul');
	expect(await kitchen.getByRole('link').allTextContents()).toEqual([
		'Recipes',
		'Products',
		'Make',
		'Package',
		'Inventory'
	]);
});

test('phone layout: selling screen fits a phone with the cart as a bottom bar', async ({
	page
}) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();

	const cookie = page.locator('.grid').getByRole('button', { name: /^Sl cookie,/ });
	await cookie.click();
	await cookie.click();
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Sl brownie,/ })
		.click();

	const cart = page.getByRole('region', { name: 'This sale' });
	const bar = cart.getByRole('button', { name: /^3 items/ });
	await expect(bar).toContainText('$8.00');
	const viewport = page.viewportSize()!;
	const box = (await cart.boundingBox())!;
	expect(Math.round(box.y + box.height), 'cart sits on the bottom edge').toBeGreaterThanOrEqual(
		viewport.height - 2
	);
	expect(box.height, 'collapsed cart leaves room for the grid').toBeLessThan(viewport.height / 2);
	// Collapsed: the lines are hidden, the first two payment types show, the rest are behind More.
	await expect(cart.getByText('2 × Sl cookie')).toBeHidden();
	await expect(cart.getByRole('button', { name: 'Cash', exact: true })).toBeVisible();
	await expect(cart.getByRole('button', { name: 'Card', exact: true })).toBeVisible();
	await expect(cart.getByRole('button', { name: 'Venmo', exact: true })).toBeHidden();
	await cart.getByRole('button', { name: 'More payment types' }).click();
	await expect(cart.getByRole('button', { name: 'Venmo', exact: true })).toBeVisible();
	await expect(cart.getByText('2 × Sl cookie')).toBeVisible();
	for (const label of ['Cash', 'Card', 'Venmo']) {
		const payBox = (await cart.getByRole('button', { name: label, exact: true }).boundingBox())!;
		expect(payBox.height, `${label} is at least 56px tall`).toBeGreaterThanOrEqual(56);
	}

	const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	expect(fits, '/sell scrolls horizontally').toBe(true);
	const tileBox = (await cookie.boundingBox())!;
	expect(tileBox.height, 'product buttons are at least 72px tall').toBeGreaterThanOrEqual(72);
	const small = await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('.sell button, .sell a')]
			.filter((el) => el.getClientRects().length > 0)
			.filter((el) => el.getBoundingClientRect().height < 44)
			.map((el) => el.textContent?.trim())
	);
	expect(small, 'controls under 44px').toEqual([]);
	await expect(page.getByRole('banner')).toContainText('Selling');
	await expect(page.getByRole('banner').getByText(/^Today: \d+ sales?$/)).toBeVisible();

	// Samples and End of day sit on the second row of the bar, beside today's count.
	const banner = page.getByRole('banner');
	const samplesBtn = banner.getByRole('button', { name: 'Samples' });
	const endOfDay = banner.getByRole('link', { name: 'End of day' });
	const today = banner.getByText(/^Today: \d+ sales?$/);
	const syncPill = banner.locator('button.sync');
	await expect(syncPill).toHaveAccessibleName(/^(Online|Offline)/);
	const [sb, eb, tb, lock, pb] = await Promise.all([
		samplesBtn.boundingBox(),
		endOfDay.boundingBox(),
		today.boundingBox(),
		banner.getByRole('button', { name: 'Lock' }).boundingBox(),
		syncPill.boundingBox()
	]);
	expect(sb!.height).toBeGreaterThanOrEqual(44);
	expect(eb!.height).toBeGreaterThanOrEqual(44);
	expect(sb!.y, 'Samples is on the second row').toBeGreaterThan(lock!.y + lock!.height - 2);
	expect(Math.abs(sb!.y - eb!.y), 'End of day shares the row').toBeLessThan(4);
	expect(Math.abs(sb!.y - tb!.y), "today's count shares the row").toBeLessThan(40);
	expect(eb!.x + eb!.width, 'End of day stays on screen').toBeLessThanOrEqual(viewport.width);
	// The connection pill fits on the same row, with a full tap target.
	expect(pb!.height, 'connection pill tap target').toBeGreaterThanOrEqual(44);
	expect(pb!.width, 'connection pill tap target').toBeGreaterThanOrEqual(44);
	expect(Math.abs(sb!.y - pb!.y), 'the connection pill shares the row').toBeLessThan(4);
	expect(pb!.x + pb!.width, 'the connection pill stays on screen').toBeLessThanOrEqual(
		viewport.width
	);
	const pillFits = await syncPill.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
	expect(pillFits, 'the connection pill text fits').toBe(true);
	const fitsBar = await page.evaluate(
		() => document.documentElement.scrollWidth <= window.innerWidth
	);
	expect(fitsBar, 'bar scrolls horizontally').toBe(true);

	// Samples mode: the cart is Samples and the payment buttons give way to Give away.
	await samplesBtn.click();
	const samples = page.getByRole('region', { name: 'Samples' });
	await expect(samples.getByRole('button', { name: 'Give away' })).toBeVisible();
	const tooSmall = await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('.sell button, .sell a')]
			.filter((el) => el.getClientRects().length > 0)
			.filter((el) => el.getBoundingClientRect().height < 44)
			.map((el) => el.textContent?.trim())
	);
	expect(tooSmall, 'controls under 44px in Samples mode').toEqual([]);
	await samplesBtn.click();

	// The discount sheet fits too.
	await cart.getByRole('button', { name: 'Discount', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Discount' });
	await expect(sheet.getByRole('button', { name: 'Apply' })).toBeVisible();
	const sheetSmall = await sheet.evaluate((el) =>
		[...el.querySelectorAll<HTMLElement>('button, input')]
			.filter((b) => b.getBoundingClientRect().height < 44)
			.map((b) => b.textContent?.trim())
	);
	expect(sheetSmall, 'discount controls under 44px').toEqual([]);
	const fitsSheet = await page.evaluate(
		() => document.documentElement.scrollWidth <= window.innerWidth
	);
	expect(fitsSheet, 'discount sheet scrolls horizontally').toBe(true);
});

test('phone layout: the Items step and an order page fit 360px with 44px controls', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (what: string) => {
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${what} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main button, main input:not([type="hidden"]), main select, main textarea, main a'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);
		expect(small, `${what} controls under 44px`).toEqual([]);
	};

	// The order orders.spec.ts saved.
	await page.goto('/orders');
	await page.getByRole('link', { name: /#\d+ Jane Order/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Jane Order/);
	await check('the Overview tab');

	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Phone Person');
	await page.getByRole('button', { name: /Next: Items/ }).click();
	const tile = page.locator('.grid').getByRole('button', { name: /^Or cookie box,/ });
	await tile.click();
	await tile.click();
	const panel = page.getByRole('region', { name: 'This order' });
	const bar = panel.getByRole('button', { name: /^2 items/ });
	await expect(bar).toContainText('$24.00');
	// The order is a bar at the bottom, above the tabs, with its lines folded away.
	await expect(panel.getByRole('button', { name: /^2 × Or cookie box/ })).toBeHidden();
	const box = (await panel.boundingBox())!;
	const tabs = (await page.getByRole('navigation', { name: 'Tabs' }).boundingBox())!;
	expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(Math.round(tabs.y) + 1);
	await check('the Items step');
	await bar.click();
	await expect(panel.getByRole('button', { name: /^2 × Or cookie box/ })).toBeVisible();
	await check('the Items step with its lines open');
});

test('phone layout: the month grid fills the screen, and a day opens in the list', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	const small = () =>
		page.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>('main button, main a')]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);

	await page.goto('/calendar?view=month');
	const grid = page.locator('.grid');
	await expect(grid).toBeVisible();
	// Measured once the page's script runs: down to the tabs, rows sharing the height.
	await expect(grid).toHaveAttribute('style', /height: \d+px/);
	const box = (await grid.boundingBox())!;
	const tabs = (await page.getByRole('navigation', { name: 'Tabs' }).boundingBox())!;
	expect(box.y + box.height).toBeLessThanOrEqual(tabs.y + 1);
	expect(box.y + box.height).toBeGreaterThanOrEqual(tabs.y - 24);
	const cells = page.locator('.grid a[data-date]');
	const rows = (await cells.count()) / 7;
	const first = (await cells.first().boundingBox())!;
	expect(first.height).toBeGreaterThanOrEqual(((box.height - 30) / rows) * 0.9);
	expect(await fits(), 'the month grid scrolls sideways').toBe(true);
	expect(await small(), 'month controls under 44px').toEqual([]);

	// Tapping a day with an entry opens the list there, highlighted.
	const busy = page.locator('.grid a[data-date]:not(.out):has(.chip)');
	const target = (await busy.count())
		? busy.first()
		: page.locator('.grid a[data-date]:not(.out)').first();
	const date = (await target.getAttribute('data-date'))!;
	await target.click();
	await expect(page).toHaveURL(new RegExp(`\\?view=list&day=${date}$`));
	const opened = page.locator(`[data-day="${date}"]`).first();
	await expect(opened).toBeInViewport();
	await expect(page.locator('[aria-current="date"]').first()).toBeVisible();
	expect(await fits(), 'the list scrolls sideways').toBe(true);
	expect(await small(), 'list controls under 44px').toEqual([]);
	await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Month' }).click();
	await expect(grid).toBeVisible();
});

test('phone layout: the calendar header and filter fit 360px with 44px controls', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	for (const url of [
		'/calendar?view=list',
		'/calendar?view=month',
		'/calendar?view=list&show=events',
		'/calendar?view=month&show=events'
	]) {
		await page.goto(url);
		await expect(page.getByRole('link', { name: 'New event' })).toBeVisible();
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
			),
			`${url} scrolls sideways`
		).toBe(true);
		const controls = [
			page.getByRole('link', { name: 'New event' }),
			...['All', 'Events', 'Orders'].map((n) =>
				page.getByRole('navigation', { name: 'Show' }).getByRole('link', { name: n })
			),
			...['List', 'Month'].map((n) =>
				page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: n })
			)
		];
		for (const c of controls) {
			const b = (await c.boundingBox())!;
			expect(b.height, `${url}: ${await c.textContent()}`).toBeGreaterThanOrEqual(44);
		}
	}
});

test('phone layout: reports do not scroll sideways and lead with the hero tile', async ({
	page
}) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	await page.goto('/reports');
	await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
	const hero = page.locator('.tile.hero');
	await expect(hero).toBeVisible();
	const tops = await page
		.locator('.tile')
		.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
	expect(tops[0], 'hero tile is first').toBe(Math.min(...tops));
	const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	expect(fits, '/reports scrolls horizontally').toBe(true);
});

test('phone layout: product page, edit page and package fit 360px', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (url: string) => {
		await page.goto(url);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const { width, small } = await page.evaluate(() => ({
			width: document.documentElement.scrollWidth,
			small: [...document.querySelectorAll<HTMLElement>('main button, main a')]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		}));
		expect(width, `${url} scrolls horizontally`).toBeLessThanOrEqual(360);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await page.goto('/products');
	await page.locator('ul.products a').first().click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	const productUrl = new URL(page.url()).pathname;
	for (const tab of ['overview', 'stock', 'history']) {
		await check(`${productUrl}?tab=${tab}`);
	}
	await check(`${productUrl}/edit`);
	await check('/products/new');
	await check('/package');
});

test('phone layout: the Sales report fits 360px with four-figure sales and 44px controls', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	// A booth sale in the thousands, so every figure on the report is wide.
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Ph big');
	await page.getByLabel('Price').fill('1234.56');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Ph big,/ })
		.click();
	await page
		.getByRole('region', { name: 'This sale' })
		.getByRole('button', { name: 'Cash', exact: true })
		.click();
	await page.getByRole('dialog', { name: 'Cash' }).getByRole('button', { name: 'Skip' }).click();
	await expect(page.getByRole('status').filter({ hasText: /^Sold/ })).toBeVisible();
	await expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);

	for (const url of [
		'/reports/sales?p=month',
		'/reports/sales?p=year',
		'/reports/sales/booth?p=month',
		'/reports/sales/booth?p=year'
	]) {
		await page.goto(url);
		if (url.includes('/booth')) {
			await expect(page.getByRole('heading', { level: 1, name: 'Booth sales' })).toBeVisible();
			await expect(page.locator('a.sale').first()).toContainText('$');
		} else {
			await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
			await expect(page.locator('tr.total td.n').first()).toContainText('$');
		}
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>('main a, main button, main select')]
				.filter((el) => el.getClientRects().length > 0)
				.filter((el) => !el.closest('svg') && !el.closest('.sr-only'))
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	}
});

test('phone layout: sales reports and the sale page fit 360px with 44px controls', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);

	const check = async (label: string) => {
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${label} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>('main a, main button, main select, main input')]
				.filter((el) => el.getClientRects().length > 0)
				.filter((el) => !el.closest('svg') && !el.closest('.sr-only'))
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);
		expect(small, `${label} controls under 44px`).toEqual([]);
	};

	await page.goto('/reports/sales?p=year');
	await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
	await check('/reports/sales');
	await page.goto('/reports/sales/booth?p=year');
	await expect(page.getByRole('heading', { level: 1, name: 'Booth sales' })).toBeVisible();
	await check('/reports/sales/booth');

	// The sale page, from the four-figure "Ph big" sale the Sales report test above made.
	await page.locator('a.sale').filter({ hasText: 'Ph big' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: /^Sale · / })).toBeVisible();
	await expect(page.locator('main').getByRole('button', { name: 'Void' })).toBeVisible();
	await check('the sale page');

	// Its Void sheet fits too.
	const sheet = page.getByRole('dialog', { name: 'Void this sale?' });
	// The button works once the page has hydrated; tap until the sheet opens.
	await expect(async () => {
		await page.locator('main').getByRole('button', { name: 'Void' }).click();
		await expect(sheet).toBeVisible({ timeout: 1000 });
	}).toPass();
	const sheetFits = await page.evaluate(
		() => document.documentElement.scrollWidth <= window.innerWidth
	);
	expect(sheetFits, 'the Void sheet scrolls horizontally').toBe(true);
	for (const b of await sheet.getByRole('button').all()) {
		expect((await b.boundingBox())!.height, await b.innerText()).toBeGreaterThanOrEqual(44);
	}
});

async function ownerSignIn(page: import('@playwright/test').Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
}

// Events these tests make, archived afterwards even when a test fails midway.
const made: string[] = [];
test.afterEach(async ({ page }) => {
	for (const path of made.splice(0)) {
		await page.goto(path);
		await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
		await page.getByLabel('More actions').click();
		await page.getByRole('button', { name: 'Archive event' }).click();
		await expect(page).toHaveURL(/\/calendar/);
	}
});

test('phone: New event opens a sheet and saves to the plan', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await ownerSignIn(page);
	await page.goto('/calendar?view=list');
	await expect(page.getByRole('link', { name: 'New event' })).toBeVisible();
	// Wait for the page's script, so the tap opens the sheet.
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: 'New event' }).click();
	const dialog = page.getByRole('dialog', { name: 'New event' });
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(/\/calendar/);

	// A blank name (spaces get past the browser's own check): the error shows inside the sheet.
	await dialog.getByLabel('Name').fill('   ');
	await dialog.getByLabel('Date').fill('2031-05-04');
	await dialog.getByRole('button', { name: 'Save event' }).click();
	await expect(dialog.getByRole('alert')).toBeVisible();
	await expect(page).toHaveURL(/\/calendar/);

	await dialog.getByLabel('Name').fill('Sheet Fair');
	await dialog.getByLabel('Date').fill('2031-05-04');
	await dialog.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	made.push(new URL(page.url()).pathname);
	await expect(page.getByRole('heading', { level: 1, name: 'Sheet Fair' })).toBeVisible();
});

test('phone: the New event sheet starts from a past event, with the date blank', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await ownerSignIn(page);
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Ph Past Fair');
	await page.getByLabel('Date').fill('2020-01-04');
	await page.getByLabel('Location').fill('Old Mill');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	made.push(new URL(page.url()).pathname);

	await page.goto('/calendar?view=list');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: 'New event' }).click();
	const dialog = page.getByRole('dialog', { name: 'New event' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel('Date')).not.toHaveValue('');
	await dialog
		.getByLabel('Start from a past event')
		.selectOption({ label: 'Ph Past Fair (Jan 4)' });
	await expect(dialog.getByLabel('Name')).toHaveValue('Ph Past Fair');
	await expect(dialog.getByLabel('Location')).toHaveValue('Old Mill');
	await expect(dialog.getByLabel('Date')).toHaveValue('');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
});

test('phone: Edit opens a sheet; errors stay in it', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await ownerSignIn(page);
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Sheet Edit Fair');
	await page.getByLabel('Date').fill('2031-05-05');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const path = new URL(page.url()).pathname;
	made.push(path);
	await page.goto(path);
	await page.waitForLoadState('networkidle');

	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Edit event' });
	await expect(dialog).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await expect(dialog.getByLabel('Name')).toHaveValue('Sheet Edit Fair');

	// Bad booth fee: the error shows inside the sheet.
	await dialog.getByLabel('Booth fee').fill('abc');
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(dialog.getByRole('alert')).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`${path}$`));

	await dialog.getByLabel('Booth fee').fill('');
	await dialog.getByLabel('Name').fill('Sheet Edited Fair');
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('heading', { level: 1, name: 'Sheet Edited Fair' })).toBeVisible();
});

test('tablet: New event goes to the page', async ({ page }) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	await ownerSignIn(page);
	await page.goto('/calendar?view=list');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: 'New event' }).click();
	await expect(page).toHaveURL(/\/events\/new$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('phone layout: the event page and its edit page fit 360px with 44px header buttons', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await ownerSignIn(page);
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Phone Layout Fair');
	await page.getByLabel('Date').fill('2031-05-06');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const path = new URL(page.url()).pathname;
	made.push(path);

	const fits = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
		);
	await page.goto(path);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Phone Layout Fair');
	expect(await fits(), 'event page scrolls sideways').toBe(true);
	for (const c of [
		page.getByRole('link', { name: 'Edit', exact: true }),
		page.getByLabel('More actions'),
		page.getByRole('link', { name: /Calendar/ }).first()
	]) {
		expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}

	await page.goto(`${path}/edit`);
	await expect(page.getByRole('heading', { level: 1, name: 'Edit event' })).toBeVisible();
	expect(await fits(), 'edit page scrolls sideways').toBe(true);
	for (const c of [
		page.getByRole('link', { name: 'Cancel', exact: true }),
		page.getByRole('button', { name: 'Save', exact: true }),
		page.getByRole('link', { name: /Phone Layout Fair/ })
	]) {
		expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
});

test('phone: saving the Edit sheet stays on the same tab and back link', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await ownerSignIn(page);
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Sheet Stay Fair');
	await page.getByLabel('Date').fill('2031-05-07');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const path = new URL(page.url()).pathname;
	made.push(path);

	const url = `${path}?tab=plan&back=${encodeURIComponent('/calendar?view=month')}`;
	await page.goto(url);
	await page.waitForLoadState('networkidle');
	const before = page.url();
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Edit event' });
	await dialog.getByLabel('Name').fill('Sheet Stayed Fair');
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('heading', { level: 1, name: 'Sheet Stayed Fair' })).toBeVisible();
	expect(page.url()).toBe(before);
	await expect(
		page.getByRole('navigation', { name: 'Event' }).getByRole('link', { name: 'Plan' })
	).toHaveAttribute('aria-current', 'page');
});

test('phone layout: settings home and a card in edit mode fit at 360px', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.setViewportSize({ width: 360, height: 740 });

	for (const url of ['/settings', '/settings/money?edit=tax']) {
		await page.goto(url);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main a[href], main button, main label.check, main input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), main select, main textarea'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	}
});

test('phone layout: backup page and a list sheet fit at 360px', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.setViewportSize({ width: 360, height: 740 });

	const checkFit = async (url: string) => {
		const fits = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth
		);
		expect(fits, `${url} scrolls horizontally`).toBe(true);
		const small = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'main a[href], main button, main summary, main input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), main select, main textarea, [role="dialog"] button, [role="dialog"] input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"])'
				)
			]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => ({ el, h: el.getBoundingClientRect().height }))
				.filter(({ h }) => h < 44)
				.map(({ el, h }) => `${el.tagName} ${el.textContent?.trim()}: ${h}`)
		);
		expect(small, `${url} controls under 44px`).toEqual([]);
	};

	await page.goto('/settings/backup');
	await expect(page.locator('[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByRole('heading', { level: 1, name: 'Backup' })).toBeVisible();
	await checkFit('/settings/backup');

	await page.goto('/settings/payment-types');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: '+ add payment type' }).click();
	await expect(page.getByRole('dialog', { name: 'Add a payment type' })).toBeVisible();
	await checkFit('/settings/payment-types (sheet)');
});

test('recipes list rows and chip row on a phone', async ({ page }) => {
	// Names are suffixed because archived names can't be reused later in the run.
	const [breads, cookies] = ['Breads T3p', 'Cookies T3p'];
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.setViewportSize({ width: 360, height: 740 });

	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	for (const name of [breads, cookies]) {
		await page.getByRole('link', { name: '+ add category' }).click();
		const add = page.getByRole('dialog', { name: 'Add a category' });
		await add.getByLabel('Name', { exact: true }).fill(name);
		await add.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(add).toHaveCount(0);
	}
	await page.goto('/recipes');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: /^Chocolate chip cookies/ }).click();
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);
	await page.getByLabel('Category', { exact: true }).selectOption({ label: breads });
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);

	await page.goto('/recipes');
	const rows = page.locator('ul.recipes a');
	const n = await rows.count();
	expect(n).toBeGreaterThan(0);
	for (let i = 0; i < n; i++) {
		const box = await rows.nth(i).boundingBox();
		expect(box!.height).toBeGreaterThanOrEqual(44);
	}
	const nav = page.getByRole('navigation', { name: 'Categories' });
	// The chip row scrolls sideways on its own instead of wrapping or widening the page.
	const overflowX = await nav.evaluate((el) => getComputedStyle(el).overflowX);
	expect(['auto', 'scroll']).toContain(overflowX);
	const ys = await nav
		.getByRole('link')
		.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
	expect(new Set(ys).size).toBe(1);
	const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	expect(fits).toBe(true);

	// Archive the categories again, so later specs see none.
	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	for (const name of [breads, cookies]) {
		await page.getByRole('link', { name: new RegExp(`^${name}( |$)`) }).click();
		const sheet = page.getByRole('dialog', { name, exact: true });
		await sheet.getByRole('button', { name: 'Archive' }).click();
		await expect(sheet).toHaveCount(0);
	}
});

test('recipe editor rows stay stacked cards on a phone', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto('/recipes');
	await page.getByRole('link', { name: /^Chocolate chip cookies/ }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await page.goto(`${new URL(page.url()).pathname}/edit`);
	await editorReady(page);

	const row = page.getByRole('group', { name: 'Ingredient 1', exact: true });
	const border = await row.evaluate((el) => getComputedStyle(el).borderTopWidth);
	expect(border).toBe('1px');
	const card = (await row.boundingBox())!;
	const stage = (await row.locator('.sg').boundingBox())!;
	// The stage cell spans the card's width, less its padding.
	expect(stage.width).toBeGreaterThanOrEqual(card.width - 24);
});

test('Home: Upcoming comes right after Orders due', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).toHaveURL(/\/$/);
	const headings = await page.locator('main h2').allTextContents();
	expect(headings.indexOf('Upcoming')).toBe(headings.indexOf('Orders due') + 1);
});
