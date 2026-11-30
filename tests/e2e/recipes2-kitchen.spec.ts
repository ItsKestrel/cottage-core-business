import { expect, test, type Locator, type Page } from '@playwright/test';
import { editorReady } from './editor';

// Runs after recipes.spec.ts (alphabetical, one worker), on the same data. One owner flow through
// the kitchen: buy flour, make a dough, continue a linked recipe from it, pack, sell, correct the
// purchase, then void back out. Home's kitchen cards are checked along the way.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

// The toast's own message; warnings (an ingredient below zero) are listed under it.
const toast = (page: Page) => page.getByRole('status').locator('.message');
const sheet = (page: Page) => page.getByRole('dialog');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const ingredient = (page: Page, n: number) =>
	page.getByRole('group', { name: `Ingredient ${n}`, exact: true });
const itemCell = (row: Locator) => row.getByRole('combobox', { name: 'Item', exact: true });
const stageSettings = (page: Page) => page.getByRole('dialog', { name: /^Stage \d+ settings$/ });

/** Sets the finished stage's name and counts it in items. */
async function finishedStage(page: Page, chip: RegExp, name: string, label: string) {
	await page.getByRole('group', { name: 'Stages' }).getByRole('button', { name: chip }).click();
	const settings = stageSettings(page);
	await settings.getByLabel('Name', { exact: true }).fill(name);
	await settings.getByLabel('Counted in').selectOption({ label: 'Items' });
	await settings.getByLabel('Item name').fill(label);
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
}

async function saveRecipe(page: Page): Promise<string> {
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	return page.url().split('/').pop()!;
}

async function openStart(page: Page, name: string) {
	await page.goto('/make');
	await page.getByRole('link', { name, exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
}

// Before everything made from it, and in an earlier month so Home's expense total for this month
// (checked by spending.spec.ts) is untouched.
const boughtOn = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const ids: Record<string, string> = {};

test('the kitchen is in the sidebar: Recipes, Products, Make, Package, Inventory', async ({
	page
}) => {
	await signIn(page);
	const nav = page.getByRole('navigation', { name: 'Main' });
	const links = await nav.getByRole('link').allTextContents();
	const from = links.indexOf('Recipes');
	expect(links.slice(from, from + 5)).toEqual([
		'Recipes',
		'Products',
		'Make',
		'Package',
		'Inventory'
	]);
	const main = page.getByRole('main');
	await expect(main.getByRole('link', { name: 'Make', exact: true })).toHaveAttribute(
		'href',
		'/make'
	);
	await expect(main.getByRole('link', { name: 'Package', exact: true })).toHaveAttribute(
		'href',
		'/package'
	);
});

test('buy flour, then create Sugar cookie dough and Cutouts with a link', async ({ page }) => {
	await signIn(page);
	await page.goto('/expenses/new');
	await page.getByLabel('Date').fill(boughtOn);
	await page.getByLabel('Amount').fill('6.00');
	await page.getByLabel('Paid to').fill('Kt mill');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await page
		.getByRole('combobox', { name: 'Item', exact: true })
		.selectOption({ label: 'New item...' });
	await page.getByLabel('New item name').fill('Kt flour');
	await page.getByLabel('Kind').selectOption({ label: 'Ingredient' });
	await page.getByLabel('Size', { exact: true }).fill('5');
	await page.getByRole('combobox', { name: /^Unit/ }).selectOption('lb');
	await page.getByLabel('How many').fill('1');
	await page.getByLabel('Price each').fill('6.00');
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	ids.expense = new URL(page.url()).pathname;

	// Sugar cookie dough: Bulk dough (stored, in batches), then Bake.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Sugar cookie dough');
	await page.getByLabel('Makes how many (yield)').fill('24');
	await page.getByRole('button', { name: '+ add stage' }).click();
	const settings = stageSettings(page);
	await expect(settings.getByLabel('Name', { exact: true })).toBeFocused();
	await page.keyboard.type('Bulk dough');
	await settings.getByRole('switch', { name: 'Stores something' }).check();
	await settings.getByLabel('Counted in').selectOption({ label: 'Batches' });
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
	await expect(
		page.getByRole('group', { name: 'Stages' }).getByRole('button', { name: /^1 Bulk dough/ })
	).toContainText('stores');
	await finishedStage(page, /^2 Make · finished$/, 'Bake', 'cookie');
	const flour = ingredient(page, 1);
	await flour.getByRole('combobox', { name: 'Stage', exact: true }).selectOption({
		label: '1 Bulk dough'
	});
	await flour.getByLabel('Amount').fill('500');
	await itemCell(flour).fill('Kt flour');
	await itemCell(flour).press('Tab');
	await expect(itemCell(flour)).toHaveValue('Kt flour');
	await flour.getByRole('combobox', { name: 'Unit' }).selectOption('g');
	ids.dough = await saveRecipe(page);

	// Cutouts starts from 1 batch of the dough, picked from the Made in-house group.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Cutouts');
	await page.getByLabel('Makes how many (yield)').fill('24');
	await finishedStage(page, /^1 Make · finished$/, 'Bake', 'cookie');
	const dough = ingredient(page, 1);
	await dough.getByLabel('Amount').fill('1');
	await itemCell(dough).pressSequentially('Sugar cookie');
	const made = dough.getByRole('group', { name: 'Made in-house' });
	await made.getByRole('option', { name: /^Sugar cookie dough - Bulk dough/ }).click();
	await expect(itemCell(dough)).toHaveValue('Sugar cookie dough - Bulk dough');
	await dough.getByRole('combobox', { name: 'Unit' }).selectOption('batch');
	ids.cutouts = await saveRecipe(page);
	await expect(page.locator('main')).toContainText('Sugar cookie dough');
});

test('make the dough to Bulk dough; Home shows it in progress', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Sugar cookie dough');
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	await sheet(page).getByLabel('Batches').fill('1');
	await sheet(page).getByRole('button', { name: 'Continue' }).click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page
		.getByRole('button', { name: 'Stop here - store Sugar cookie dough - Bulk dough' })
		.click();
	await sheet(page).getByRole('radio', { name: 'Fridge' }).check();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText('Stored 1 batch Sugar cookie dough - Bulk dough');

	await page.goto('/');
	const progress = card(page, 'In progress').getByRole('link', {
		name: 'Sugar cookie dough - 1 batch Bulk dough (Fridge)'
	});
	await expect(progress).toHaveAttribute('href', `/make/${ids.dough}?back=%2F`);
});

test('continue Cutouts from the dough to Finish; Home shows it ready to package', async ({
	page
}) => {
	await signIn(page);
	await openStart(page, 'Cutouts');
	const doughSection = page.getByRole('region', { name: /^Bulk dough/ });
	await expect(doughSection).toContainText('Sugar cookie dough');
	await doughSection.getByRole('button', { name: /^1 batch, Made .+, Fridge$/ }).click();
	await sheet(page).getByRole('button', { name: 'Use' }).click();
	await page
		.getByRole('region', { name: 'Starting from' })
		.getByRole('link', { name: 'Continue' })
		.click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Finish - store Cutouts' }).click();
	await expect(sheet(page).getByLabel('How many?')).toHaveValue('24');
	await sheet(page).getByRole('radio', { name: 'Pantry' }).check();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText('Stored 24 cookies Cutouts');

	await page.goto('/');
	await expect(card(page, 'In progress')).not.toContainText('Sugar cookie dough');
	const ready = card(page, 'Ready to package').getByRole('link', { name: 'Cutouts - 24 cookies' });
	await expect(ready).toHaveAttribute('href', '/package');
});

test('pack 2 of a 2-pack product, then see it ready to sell', async ({ page }) => {
	await signIn(page);
	await page.goto('/products/new');
	await page.getByLabel('Name').fill('Cutouts 2-pack');
	await page.getByLabel('Price').fill('5.00');
	const contents = page.getByRole('region', { name: 'Contents' });
	await contents.getByRole('button', { name: 'Add contents line' }).click();
	await contents.getByRole('combobox', { name: 'Contents item' }).fill('Cutouts');
	await contents.getByRole('option', { name: 'Cutouts', exact: true }).click();
	await contents.getByLabel('Contents amount').fill('2');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	ids.product = page.url().split('/').pop()!;

	await page.goto('/');
	await card(page, 'Ready to package').getByRole('link', { name: 'Cutouts - 24 cookies' }).click();
	await expect(page).toHaveURL(/\/package$/);
	await page
		.getByRole('region', { name: 'Pack into' })
		.getByRole('link', { name: /^Cutouts 2-pack/ })
		.click();
	await expect(page.locator('.pack[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('How many packs?').fill('2');
	await expect(page.getByRole('region', { name: 'Takes' }).getByLabel('Take Cutouts')).toHaveValue(
		'4'
	);
	await page.getByRole('button', { name: 'Pack 2' }).click();
	await expect(page).toHaveURL(/\/package$/);
	await expect(toast(page)).toHaveText('Packed 2 Cutouts 2-pack');

	await page.goto('/');
	await expect(card(page, 'Ready to sell')).toContainText('Cutouts 2-pack - 2 fresh');
	await expect(card(page, 'Ready to package')).toContainText('Cutouts - 20 cookies');
});

test('correct the flour purchase and see the cascade message', async ({ page }) => {
	await signIn(page);
	await page.goto(ids.expense);
	await page.getByRole('link', { name: 'Correct this expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/new\?from=[^&]+&replace=1$/);
	await page.getByLabel('Amount', { exact: true }).first().fill('9.00');
	await page.getByLabel('Price each').fill('9.00');
	await page.getByLabel('Why is it being corrected?').fill('Wrong price');
	await page.getByRole('button', { name: 'Save expense' }).click();
	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('status').filter({ hasText: 'This changed costs for' })).toHaveText(
		'This changed costs for 2 make sessions and 1 pack'
	);
});

test('void the pack, then the session', async ({ page }) => {
	await signIn(page);
	await page.goto('/sessions');
	await page.getByRole('link', { name: 'Cutouts 2-pack', exact: true }).click();
	await expect(page).toHaveURL(/\/sessions\/pack\/[0-9a-f-]{36}$/);
	await page.getByLabel('Reason').fill('Packed by mistake');
	await page.getByRole('button', { name: 'Void pack' }).click();
	await expect(page.getByText('Voided: Packed by mistake')).toBeVisible();

	await page.goto('/sessions');
	await page.getByRole('link', { name: 'Cutouts', exact: true }).click();
	await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
	await page.getByLabel('Reason').fill('Made by mistake');
	await page.getByRole('button', { name: 'Void session' }).click();
	await expect(page.getByText('Voided: Made by mistake')).toBeVisible();

	// The dough the session used is back in progress, and nothing is left to package or sell.
	await page.goto('/');
	await expect(
		card(page, 'In progress').getByRole('link', {
			name: 'Sugar cookie dough - 1 batch Bulk dough (Fridge)'
		})
	).toBeVisible();
	await expect(card(page, 'Ready to package')).not.toContainText('Cutouts');
	await expect(card(page, 'Ready to sell')).not.toContainText('Cutouts 2-pack');
});
