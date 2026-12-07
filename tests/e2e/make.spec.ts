import { expect, test, type Locator, type Page } from '@playwright/test';
import { editorReady } from './editor';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner. Make pages are
// the baking area: their own auto-lock, no app-area requests, and no money.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const ingredient = (page: Page, n: number) =>
	page.getByRole('group', { name: `Ingredient ${n}`, exact: true });
const itemCell = (row: Locator) => row.getByRole('combobox', { name: 'Item', exact: true });
const stageCell = (row: Locator) => row.getByRole('combobox', { name: 'Stage', exact: true });
const stageChip = (page: Page, name: RegExp) =>
	page.getByRole('group', { name: 'Stages' }).getByRole('button', { name });
const stageSettings = (page: Page) => page.getByRole('dialog', { name: /^Stage \d+ settings$/ });

/** Adds a stage before the finished one and sets how it stores. */
async function addStage(
	page: Page,
	name: string,
	unit: 'Batches' | 'Items' | 'Weight',
	extra?: string,
	opts: { kit?: boolean } = {}
) {
	await page.getByRole('button', { name: '+ add stage' }).click();
	const settings = stageSettings(page);
	await expect(settings.getByLabel('Name', { exact: true })).toBeFocused();
	await page.keyboard.type(name);
	await settings.getByRole('switch', { name: 'Stores something' }).check();
	if (opts.kit) await settings.getByRole('switch', { name: 'Kit' }).check();
	await settings.getByLabel('Counted in').selectOption({ label: unit });
	if (unit === 'Items' && extra) await settings.getByLabel('Item name').fill(extra);
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
}

/** Renames the finished stage and sets its unit. */
async function finishedStage(
	page: Page,
	chip: RegExp,
	name: string,
	unit: 'Items' | 'Weight',
	extra: string
) {
	await stageChip(page, chip).click();
	const settings = stageSettings(page);
	await settings.getByLabel('Name', { exact: true }).fill(name);
	await settings.getByLabel('Counted in').selectOption({ label: unit });
	if (unit === 'Items') await settings.getByLabel('Item name').fill(extra);
	else await settings.getByLabel('One batch makes', { exact: true }).fill(extra);
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
}

/** Fills ingredient row n with a new or existing item in a stage. */
async function line(page: Page, n: number, stage: string, amount: string, item: string) {
	if (n > 1) await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const row = ingredient(page, n);
	await stageCell(row).selectOption({ label: stage });
	await row.getByLabel('Amount').fill(amount);
	await itemCell(row).fill(item);
	await itemCell(row).press('Tab');
	await expect(itemCell(row)).toHaveValue(item);
	await row.getByRole('combobox', { name: 'Unit' }).selectOption('g');
}

async function stepIn(page: Page, n: number, stage: string, text: string) {
	if (n > 1) await page.getByRole('button', { name: 'Add step' }).click();
	const group = page.getByRole('group', { name: `Step ${n}`, exact: true });
	await stageCell(group).selectOption({ label: stage });
	await group.getByRole('textbox', { name: `Step ${n}` }).fill(text);
}

async function saveRecipe(page: Page) {
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
}

const recipeIds: Record<string, string> = {};

async function openStart(page: Page, name: string) {
	await page.goto('/make');
	await page.getByRole('link', { name, exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
}
const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');
// The toast's own message; warnings (an ingredient below zero) are listed under it.
const toast = (page: Page) => page.getByRole('status').locator('.message');

async function startScratch(page: Page, batches: string) {
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	await expect(sheet(page).getByRole('heading', { name: 'How many batches?' })).toBeVisible();
	await sheet(page).getByLabel('Batches').fill(batches);
	await sheet(page).getByRole('button', { name: 'Continue' }).click();
	await expect(page).toHaveURL(/\/session\?from=scratch&batches=/);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
}

test('set up recipes to make', async ({ page }) => {
	await signIn(page);
	// Bulk dough (batches) -> Dough balls (cookies) -> Bake (finished, cookies).
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Mk cookies');
	await page.getByLabel('Makes how many (yield)').fill('48');
	await addStage(page, 'Bulk dough', 'Batches');
	await addStage(page, 'Dough balls', 'Items', 'cookie');
	await finishedStage(page, /^3 Make · finished$/, 'Bake', 'Items', 'cookie');
	await line(page, 1, '1 Bulk dough', '500', 'Mk flour');
	await line(page, 2, '2 Dough balls', '250', 'Mk butter');
	await stepIn(page, 1, '1 Bulk dough', 'Cream the butter');
	await stepIn(page, 2, '2 Dough balls', 'Scoop 2 tbsp balls');
	await stepIn(page, 3, '3 Bake', 'Bake 11 minutes');
	await saveRecipe(page);
	recipeIds.cookies = page.url().split('/').pop()!;

	// Royal icing: one stage, 500 g a batch.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Mk icing');
	await page.getByLabel('Makes how many (yield)').fill('1');
	await finishedStage(page, /^1 Make · finished$/, 'Make', 'Weight', '500');
	await line(page, 1, '1 Make', '400', 'Mk sugar');
	await saveRecipe(page);
	recipeIds.icing = page.url().split('/').pop()!;

	// Iced cookies: 250 g of icing in Decorate, a later stage, so it's an ingredient choice.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Mk iced cookies');
	await page.getByLabel('Makes how many (yield)').fill('12');
	await page.getByRole('button', { name: '+ add stage' }).click();
	await page.keyboard.type('Bake');
	await page.keyboard.press('Enter');
	await finishedStage(page, /^2 Make · finished$/, 'Decorate', 'Items', 'cookie');
	await line(page, 1, '1 Bake', '100', 'Mk flour');
	await line(page, 2, '2 Decorate', '250', 'Mk icing');
	await stepIn(page, 1, '2 Decorate', 'Pipe the icing');
	await saveRecipe(page);
	recipeIds.iced = page.url().split('/').pop()!;
});

test('the recipe page and Make keep the screen on', async ({ page }) => {
	// A stand-in wake lock that counts the locks held.
	await page.addInitScript(() => {
		const w = { asked: 0, held: 0 };
		(window as unknown as { __wake: typeof w }).__wake = w;
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: {
				request: async () => {
					w.asked++;
					w.held++;
					let released = false;
					return {
						release: async () => {
							if (!released) w.held--;
							released = true;
						},
						addEventListener: () => {}
					};
				}
			}
		});
	});
	await signIn(page);
	const held = () => page.evaluate(() => (window as any).__wake.held);
	await page.goto(`/recipes/${recipeIds.cookies}`);
	await expect(page.locator('.recipe-page[data-hydrated="true"]')).toBeAttached();
	await expect.poll(held).toBe(1);
	// Client-side navigation away releases it (a goto would reload and reset the stand-in).
	await page.getByRole('link', { name: 'Back to Recipes' }).click();
	await expect(page).toHaveURL(/\/recipes$/);
	await expect.poll(held).toBe(0);
	await page.goto(`/make/${recipeIds.cookies}/session?from=scratch&batches=1`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await expect.poll(held).toBe(1);
});

test('start from scratch, stop at bulk dough, lot appears in Bulk dough', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Mk cookies');
	await expect(page.getByText('1 batch makes 48 cookies')).toBeVisible();
	await expect(section(page, 'Bulk dough')).toContainText('None on hand');
	await expect(section(page, 'Dough balls')).toContainText('None on hand');
	await expect(section(page, 'Bake')).toContainText('0 cookies on hand · ready to package');
	await expect(page.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/sessions');

	await startScratch(page, '1 1/2');
	await expect(page.getByText('From scratch - 1 1/2 batches')).toBeVisible();
	// Nothing is on hand yet: the session says what to check, and saving still works.
	const check = page.getByRole('status');
	await expect(check.locator('.message')).toHaveText('Check before making');
	await expect(check).toContainText('Short on Mk flour: need 750 g, have 0 g');
	const bulk = page.getByRole('region', { name: '1 Bulk dough' });
	await expect(bulk.getByRole('checkbox', { name: '750 g Mk flour' })).toBeVisible();
	// A fraction of a batch shows totals only: no 1-batch switch.
	await expect(bulk.getByRole('radiogroup', { name: /amounts$/ })).toHaveCount(0);
	await expect(bulk.getByRole('checkbox', { name: 'Cream the butter' })).toBeVisible();
	await bulk.getByRole('checkbox', { name: 'Cream the butter' }).check();

	await bulk.getByRole('button', { name: 'Stop here - store Mk cookies - Bulk dough' }).click();
	const stop = sheet(page);
	await expect(stop.getByRole('heading', { name: 'Store Mk cookies - Bulk dough' })).toBeVisible();
	await expect(stop.getByLabel('How many?')).toHaveValue('1 1/2');
	await expect(stop.getByText('Expected 1 1/2', { exact: true })).toBeVisible();
	await stop.getByRole('radio', { name: 'Fridge' }).check();
	// The chosen option's highlight fills the control top to bottom.
	const group = await stop.getByRole('radiogroup', { name: 'Where?' }).boundingBox();
	const chosen = await stop.locator('.seg label:has(input:checked)').first().boundingBox();
	expect(Math.abs(group!.height - chosen!.height)).toBeLessThanOrEqual(2);
	await stop.getByRole('button', { name: 'Save' }).click();

	await expect(page).toHaveURL(new RegExp(`/make/${recipeIds.cookies}$`));
	await expect(toast(page)).toHaveText('Stored 1 1/2 batches Mk cookies - Bulk dough');
	await expect(page.getByRole('status')).toContainText('Mk flour is below zero: -750 g');
	await expect(
		section(page, 'Bulk dough').getByRole('button', { name: /^1 1\/2 batches, Made .+, Fridge$/ })
	).toBeVisible();
});

test('continue from 1 of 1 1/2 batches; the 1/2 stays', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Mk cookies');
	await section(page, 'Bulk dough')
		.getByRole('button', { name: /^1 1\/2 batches, Made/ })
		.click();
	const amount = sheet(page);
	await expect(amount.getByRole('heading', { name: 'How much are you using?' })).toBeVisible();
	await expect(amount.getByLabel('Amount')).toHaveValue('1 1/2');
	await amount.getByLabel('Amount').fill('2');
	await amount.getByRole('button', { name: 'Use' }).click();
	await expect(amount.getByRole('alert')).toContainText('That is more than the lot holds');
	await amount.getByLabel('Amount').fill('1');
	await amount.getByRole('button', { name: 'Use' }).click();
	const using = page.getByRole('region', { name: 'Starting from' });
	await expect(using).toContainText('1 of 1 1/2 batches');
	await using.getByRole('link', { name: 'Continue' }).click();

	await expect(page).toHaveURL(/\/session\?from=[0-9a-f-]+&lot=/);
	await expect(page.getByText(/^Using 1 batch bulk dough \(.+, fridge\)$/)).toBeVisible();
	await expect(page.getByRole('region', { name: '1 Bulk dough, done' })).toBeVisible();
	const balls = page.getByRole('region', { name: '2 Dough balls' });
	await expect(balls.getByRole('checkbox', { name: '250 g Mk butter' })).toBeVisible();
	await balls.getByRole('button', { name: 'Stop here - store Mk cookies - Dough balls' }).click();
	const stop = sheet(page);
	await expect(stop.getByLabel('How many?')).toHaveValue('48');
	await expect(
		stop.getByText('Expected 48 - counted in cookies from here on', { exact: true })
	).toBeVisible();
	await expect(stop).toContainText('1 of 1 1/2 batches bulk dough');
	await expect(stop).toContainText('1/2 batch stays in the fridge');
	await stop.getByLabel('How many?').fill('46');
	await stop.getByRole('radio', { name: 'Freezer' }).check();
	await stop.getByRole('button', { name: 'Save' }).click();

	await expect(toast(page)).toHaveText('Stored 46 cookies Mk cookies - Dough balls');
	await expect(
		section(page, 'Bulk dough').getByRole('button', { name: /^1\/2 batch, Made .+, Fridge$/ })
	).toBeVisible();
	await expect(
		section(page, 'Dough balls').getByRole('button', { name: /^46 cookies, Made .+, Freezer$/ })
	).toBeVisible();
});

test('Finish stores baked cookies; starting screen shows ready to package', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Mk cookies');
	await section(page, 'Dough balls')
		.getByRole('button', { name: /^46 cookies/ })
		.click();
	await sheet(page).getByRole('button', { name: 'Use' }).click();
	await page
		.getByRole('region', { name: 'Starting from' })
		.getByRole('link', { name: 'Continue' })
		.click();

	await expect(page.getByRole('region', { name: '1 Bulk dough, done' })).toBeVisible();
	await expect(page.getByRole('region', { name: '2 Dough balls, done' })).toBeVisible();
	const bake = page.getByRole('region', { name: '3 Bake' });
	await bake.getByRole('checkbox', { name: 'Bake 11 minutes' }).check();
	await page.getByRole('button', { name: 'Finish - store Mk cookies' }).click();
	const stop = sheet(page);
	// A count carries through: 46 dough balls make 46 cookies.
	await expect(stop.getByLabel('How many?')).toHaveValue('46');
	await expect(stop.getByText('Expected 46', { exact: true })).toBeVisible();
	await stop.getByRole('button', { name: 'Save' }).click();

	await expect(toast(page)).toHaveText('Stored 46 cookies Mk cookies');
	await expect(section(page, 'Bake')).toContainText('46 cookies on hand · ready to package');
	await expect(section(page, 'Dough balls')).toContainText('None on hand');
});

test('make icing inline while decorating', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Mk iced cookies');
	await startScratch(page, '1');
	const decorate = page.getByRole('region', { name: '2 Decorate' });
	const icing = decorate.getByRole('group', { name: 'Mk icing' });
	await expect(icing).toContainText('250 g Mk icing');
	await expect(icing).toContainText('None on hand - make it now.');
	await expect(icing.getByLabel('Batches of Mk icing to make')).toHaveValue('1');
	// Its stages are inline, scaled to the whole batch being made.
	await expect(icing.getByRole('checkbox', { name: '400 g Mk sugar' })).toBeVisible();
	await page.getByRole('button', { name: 'Finish - store Mk iced cookies' }).click();
	await expect(sheet(page).getByLabel('How many?')).toHaveValue('12');
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText('Stored 12 cookies Mk iced cookies');

	// The icing made now was stored, and what wasn't used stays.
	await openStart(page, 'Mk icing');
	await expect(section(page, 'Make')).toContainText('250 g on hand · ready to package');

	// Now there's icing on hand, it's the default.
	await openStart(page, 'Mk iced cookies');
	await startScratch(page, '1');
	const again = page
		.getByRole('region', { name: '2 Decorate' })
		.getByRole('group', { name: 'Mk icing' });
	await expect(again.getByRole('radio', { name: 'Use on hand' })).toBeChecked();
	await expect(again.getByRole('textbox', { name: /^Use from 250 g/ })).toHaveValue('250');
});

test('lot actions on the starting screen: move, count and toss', async ({ page }) => {
	await signIn(page);
	await openStart(page, 'Mk cookies');
	const bulk = section(page, 'Bulk dough');
	await bulk.getByRole('button', { name: /^More for 1\/2 batch/ }).click();
	await sheet(page).getByRole('button', { name: 'Move' }).click();
	await sheet(page).getByRole('radio', { name: 'Freezer' }).check();
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(sheet(page)).toHaveCount(0);
	await expect(bulk.getByRole('button', { name: /^1\/2 batch, Made .+, Freezer$/ })).toBeVisible();

	await bulk.getByRole('button', { name: /^More for 1\/2 batch/ }).click();
	await sheet(page).getByRole('button', { name: 'Count' }).click();
	await sheet(page).getByLabel('How much is left?').fill('1/4');
	await sheet(page).getByRole('button', { name: 'Save' }).click();
	await expect(bulk.getByRole('button', { name: /^1\/4 batch, Made/ })).toBeVisible();

	await bulk.getByRole('button', { name: /^More for 1\/4 batch/ }).click();
	await sheet(page).getByRole('button', { name: 'Toss' }).click();
	await sheet(page).getByRole('button', { name: 'Toss' }).click();
	await expect(sheet(page).getByRole('alert')).toHaveText('Give a reason');
	await sheet(page).getByLabel('Why?').fill('Freezer burn');
	await sheet(page).getByRole('button', { name: 'Toss' }).click();
	await expect(bulk).toContainText('None on hand');
});

test('toss a lot from the item page', async ({ page }) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await expect(page.getByRole('link', { name: 'Mk iced cookies', exact: true })).toBeVisible();
	const onHand = page.getByRole('group', { name: 'On hand' });
	await expect(onHand).toContainText('12 cookies');
	await expect(page.getByRole('heading', { name: 'Packages' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Add stock or set cost' })).toHaveCount(0);
	await expect(page.getByLabel('Kind')).toHaveCount(0);
	const tabs = page.getByRole('navigation', { name: 'Item' });
	await expect(tabs.getByRole('link', { name: 'Lots' })).toHaveAttribute('aria-current', 'page');
	await expect(tabs.getByRole('link', { name: 'History' })).toBeVisible();
	await expect(page.getByText('Made', { exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: '+ Add stock' })).toHaveCount(0);

	const open = page.getByRole('region', { name: 'Open lots' });
	const lot = open.locator('li[id^="lot-"]').first();
	await expect(lot).toContainText('12 cookies');
	await lot.getByRole('link', { name: /^12 cookies/ }).click();
	const lotSheet = page.getByRole('dialog');
	await expect(lotSheet).toContainText('12 cookies');
	await lotSheet.getByRole('radio', { name: 'Toss' }).check();
	await lotSheet.getByRole('button', { name: 'Toss', exact: true }).click();
	await expect(lotSheet.getByRole('alert')).toHaveText('Give a reason');
	await lotSheet.getByRole('textbox', { name: 'Why?' }).fill('Dropped');
	await lotSheet.getByRole('button', { name: 'Toss', exact: true }).click();
	await expect(lotSheet).toHaveCount(0);
	await expect(open).toContainText('None on hand');
	await expect(onHand).toContainText('0 cookies');
	await page.getByText('Closed lots (1)').click();
	await expect(page.getByText(/^12 cookies - Tossed or given away/)).toBeVisible();
});

test('a link to a closed lot opens the Closed fold', async ({ page }) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
	const itemPath = new URL(page.url()).pathname;
	const closed = page.locator('details', { hasText: 'Closed lots (1)' });
	const lotId = await closed.locator('li[id^="lot-"]').first().getAttribute('id');
	await expect(closed.locator(`#${lotId}`)).toBeHidden();

	await page.goto(`${itemPath}#${lotId}`);
	const lot = page.locator(`#${lotId}`);
	await expect(lot).toBeVisible();
	await expect(closed).toHaveAttribute('open', '');

	// History's View lot goes to the Lots tab and the lot, open or closed.
	await page.goto(`${itemPath}?tab=history`);
	const viewLot = page.getByRole('link', { name: 'View lot' }).first();
	await expect(viewLot).toHaveAttribute('href', `?tab=lots#${lotId}`);
	await viewLot.click();
	await expect(page.locator(`#${lotId}`)).toBeVisible();

	await lot.getByText('Undo...').click();
	await lot.getByLabel('Reason').fill('Mis-tap');
	await lot.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('12 cookies');
});

test('lot sheet: move and count', async ({ page, browser }) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
	const itemPath = new URL(page.url()).pathname;
	const open = page.getByRole('region', { name: 'Open lots' });
	const lot = open.locator('li[id^="lot-"]').first();
	const lotId = (await lot.getAttribute('id'))!.slice('lot-'.length);
	const row = lot.getByRole('link', { name: /^12 cookies/ });
	await expect(row).toHaveAttribute('href', `?sheet=lot&lot=${lotId}`);

	await row.click();
	const lotSheet = page.getByRole('dialog');
	await expect(lotSheet.getByRole('radio', { name: 'Move' })).toBeChecked();
	await expect(lotSheet.getByRole('button', { name: 'Return to stock' })).toHaveCount(0);
	await lotSheet.getByRole('combobox', { name: /^To/ }).selectOption('freezer');
	await lotSheet.getByRole('button', { name: 'Move', exact: true }).click();
	await expect(lotSheet).toHaveCount(0);
	await expect(lot).toContainText('Freezer');

	await lot.getByRole('link', { name: /^12 cookies/ }).click();
	await lotSheet.getByRole('radio', { name: 'Count' }).check();
	await lotSheet.getByLabel('How much is left?').fill('10');
	await lotSheet.getByRole('button', { name: 'Save count' }).click();
	await expect(lotSheet).toHaveCount(0);
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('10 cookies');

	// Without JavaScript the row's link opens the sheet, and a failed count reopens it.
	const context = await browser.newContext({ javaScriptEnabled: false });
	const noJs = await context.newPage();
	await signIn(noJs);
	await noJs.goto(`${itemPath}?sheet=lot&lot=${lotId}`);
	const staticSheet = noJs.getByRole('dialog');
	await expect(staticSheet).toContainText('10 cookies');
	await staticSheet.getByRole('radio', { name: 'Count' }).check();
	await staticSheet.getByLabel('How much is left?').fill('lots');
	await staticSheet.getByRole('button', { name: 'Save count' }).click();
	await expect(staticSheet).toBeVisible();
	await expect(staticSheet.getByRole('alert')).toHaveText('Enter how much is left');
	await expect(staticSheet.getByLabel('How much is left?')).toHaveValue('lots');
	await context.close();
});

test('a lot action on a lot closed elsewhere shows its error without JavaScript', async ({
	page,
	browser
}) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
	const itemPath = new URL(page.url()).pathname;
	const open = page.getByRole('region', { name: 'Open lots' });
	const lot = open.locator('li[id^="lot-"]').first();
	const lotId = (await lot.getAttribute('id'))!.slice('lot-'.length);

	const context = await browser.newContext({ javaScriptEnabled: false });
	const noJs = await context.newPage();
	await signIn(noJs);
	await noJs.goto(`${itemPath}?sheet=lot&lot=${lotId}`);
	const staticSheet = noJs.getByRole('dialog');
	await staticSheet.getByRole('radio', { name: 'Count' }).check();
	await staticSheet.getByLabel('How much is left?').fill('5');

	// The lot is tossed from the other page while this one is still open.
	await lot.getByRole('link', { name: /^10 cookies/ }).click();
	const lotSheet = page.getByRole('dialog');
	await lotSheet.getByRole('radio', { name: 'Toss' }).check();
	await lotSheet.getByRole('textbox', { name: 'Why?' }).fill('Dropped');
	await lotSheet.getByRole('button', { name: 'Toss', exact: true }).click();
	await expect(lotSheet).toHaveCount(0);

	await staticSheet.getByRole('button', { name: 'Save count' }).click();
	// Shown once: under the lot's row in Closed lots, with the fold open.
	const gone = noJs.getByRole('alert').filter({ hasText: 'This lot is no longer available' });
	await expect(gone).toHaveCount(1);
	await expect(noJs.locator('li.closed-lot').getByRole('alert')).toBeVisible();
	await context.close();

	// Put the lot back for the tests after this one.
	await page.getByText('Closed lots (1)').click();
	const closed = page.locator('li.closed-lot').first();
	await closed.getByText('Undo...').click();
	await closed.getByLabel('Reason').fill('Test cleanup');
	await closed.getByRole('button', { name: 'Undo', exact: true }).click();
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('10 cookies');
});

test('Make pages request no app-area data', async ({ page }) => {
	await signIn(page);
	const appData: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (u.pathname.endsWith('__data.json') && !u.pathname.startsWith('/make'))
			appData.push(u.pathname);
	});
	await page.goto('/make');
	await page.getByRole('link', { name: 'Mk cookies', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Mk cookies' })).toBeVisible();
	expect(await page.locator('body').innerText()).not.toMatch(/\$\d|cost|price|margin/i);
	// Only Make pages' own idle lock: the app's would ping app activity.
	await expect(page.locator('form[action="/lock"][hidden]')).toHaveCount(1);
	await expect(page.locator('div[data-sveltekit-preload-data="off"]')).toHaveCount(1);

	await startScratch(page, '2');
	await expect(page.getByRole('checkbox', { name: '1000 g Mk flour' })).toBeVisible();
	await page.getByRole('button', { name: 'Finish - store Mk cookies' }).click();
	expect(await page.locator('body').innerText()).not.toMatch(/\$\d|cost|price|margin/i);
	await expect(page.locator('form[action="/lock"][hidden]')).toHaveCount(1);
	await sheet(page).getByRole('button', { name: 'Cancel' }).click();
	await page.getByRole('link', { name: 'Back' }).click();
	await expect(page).toHaveURL(new RegExp(`/make/${recipeIds.cookies}$`));
	expect(appData).toEqual([]);
});

test('the save button is disabled while posting', async ({ page }) => {
	await signIn(page);
	await page.goto(`/make/${recipeIds.cookies}/session?from=scratch&batches=1`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	const saving = (u: URL) => u.pathname.endsWith('/session') && u.search.includes('/save');
	await page.route(saving, async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		await held;
		await route.continue();
	});
	await page.getByRole('button', { name: 'Stop here - store Mk cookies - Bulk dough' }).click();
	const save = sheet(page).locator('button[type="submit"]');
	await save.click();
	await expect(save).toBeDisabled();
	await expect(save).toHaveText('Saving...');
	release();
	await expect(toast(page)).toHaveText('Stored 1 batch Mk cookies - Bulk dough');
	await page.unroute(saving);
});

test('the stop sheet can backdate a session to an earlier day', async ({ page }) => {
	await signIn(page);
	await page.goto(`/make/${recipeIds.cookies}/session?from=scratch&batches=1`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Stop here - store Mk cookies - Bulk dough' }).click();
	const stop = sheet(page);
	await stop.getByRole('button', { name: 'Today' }).click();
	const day = stop.getByLabel('Day');
	await expect(day).toBeFocused();
	const today = (await day.getAttribute('max'))!;
	await expect(day).toHaveValue(today);
	// Two days back, read the way the starting screen writes it ("Mon Nov 23").
	const back = new Date(`${today}T12:00:00Z`);
	back.setUTCDate(back.getUTCDate() - 2);
	await day.fill(back.toISOString().slice(0, 10));
	const dayText = new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	})
		.format(back)
		.replace(',', '');
	await stop.getByRole('button', { name: 'Save' }).click();
	await expect(toast(page)).toHaveText('Stored 1 batch Mk cookies - Bulk dough');
	await expect(
		section(page, 'Bulk dough').getByRole('button', {
			name: new RegExp(`^1 batch, Made ${dayText}, (Pantry|Fridge|Freezer)$`)
		})
	).toBeVisible();
});

test('a recipe photo shows on the Make page from the baking area', async ({ page }) => {
	await signIn(page);
	await page.goto(`/recipes/${recipeIds.cookies}`);
	await page.getByLabel('Photo (optional)').setInputFiles('tests/e2e/fixtures/receipt.jpg');
	await page.getByRole('button', { name: 'Save photo' }).click();
	await expect(page.getByRole('img', { name: /Photo of Mk cookies/ })).toBeVisible();

	const requested: string[] = [];
	page.on('request', (r) => requested.push(new URL(r.url()).pathname));
	await page.goto(`/make/${recipeIds.cookies}/session?from=scratch&batches=1`);
	const img = page.getByRole('img', { name: /Photo of Mk cookies/ });
	await expect(img).toBeVisible();
	expect(await img.getAttribute('src')).toBe(`/make/${recipeIds.cookies}/photo`);
	expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
	// Make pages must stay in the baking area: an app-area request would lock a baker mid-bake.
	expect(requested).toContain(`/make/${recipeIds.cookies}/photo`);
	expect(requested.filter((p) => p.startsWith('/recipes') || p.startsWith('/products'))).toEqual(
		[]
	);
});

test('Make pages outlast the main auto-lock, and leaving them asks for the PIN', async ({
	page,
	browser
}) => {
	// The server's clock can't be faked, so this waits out a real 1-minute main auto-lock.
	test.setTimeout(150_000);
	await signIn(page);
	await page.goto('/settings/security?edit=locks');
	const locks = page.getByRole('region', { name: 'Auto-lock' });
	await locks.getByLabel('Auto-lock after (minutes)').fill('1');
	await locks.getByRole('button', { name: 'Save' }).click();
	await expect(locks.getByText('Saved.')).toBeVisible();

	try {
		await openStart(page, 'Mk cookies');
		await expect(page.locator('div[data-sveltekit-preload-data="off"]')).toHaveCount(1);

		const appData: string[] = [];
		page.on('request', (r) => {
			const u = new URL(r.url());
			if (u.pathname.endsWith('__data.json') && !u.pathname.startsWith('/make'))
				appData.push(u.pathname);
		});

		await page.waitForTimeout(65_000);

		// Hovering or touching a link must not preload an app page: that would lock the session.
		const history = page.getByRole('link', { name: 'History' });
		const ping = page.waitForResponse((r) => r.url().endsWith('/make/keepalive'));
		await history.hover();
		await history.dispatchEvent('touchstart');
		expect((await ping).status()).toBe(204);
		await page.waitForTimeout(500);
		expect(appData).toEqual([]);
		await page.reload();
		await expect(page).toHaveURL(new RegExp(`/make/${recipeIds.cookies}$`));
		await expect(page.getByRole('button', { name: 'Start from scratch' })).toBeVisible();

		// Moving around Make pages stays in the baking area; leaving checks the main auto-lock.
		await page.locator('main').getByRole('link', { name: /Make/ }).first().click();
		await expect(page).toHaveURL(/\/make$/);
		await page.getByRole('link', { name: 'Home' }).click();
		await expect(page).toHaveURL(/\/unlock$/);
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Unlock' }).click();
		await expect(page).not.toHaveURL(/\/unlock$/);

		// A lock on a making session returns to it, with its start, after the PIN.
		await page.clock.install();
		await page.goto(`/make/${recipeIds.cookies}/session?from=scratch&batches=2`);
		await expect(page.getByRole('checkbox', { name: '1000 g Mk flour' })).toBeVisible();
		await page.clock.fastForward('01:01:00');
		await expect(page).toHaveURL(/\/unlock\?returnTo=/);
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Unlock' }).click();
		await expect(page).toHaveURL(
			new RegExp(`/make/${recipeIds.cookies}/session\\?from=scratch&batches=2$`)
		);
		await expect(page.getByRole('checkbox', { name: '1000 g Mk flour' })).toBeVisible();
	} finally {
		// The page may be locked, so put the default back from a fresh sign-in.
		const fresh = await browser.newPage();
		try {
			await signIn(fresh);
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

test('Make keeps the menu and Back returns to where you came from', async ({ page }) => {
	await signIn(page);
	await page.setViewportSize({ width: 1200, height: 800 });
	await page.goto(`/recipes/${recipeIds.cookies}`);
	await page.getByRole('link', { name: 'Make', exact: true }).last().click();
	await expect(page).toHaveURL(new RegExp(`/make/${recipeIds.cookies}\\?back=`));
	await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
	const back = page.locator('main a.back').first();
	await expect(back).toHaveText('← Mk cookies');
	await back.click();
	await expect(page).toHaveURL(new RegExp(`/recipes/${recipeIds.cookies}$`));

	await page.goto(`/make/${recipeIds.cookies}?back=https://evil.example`);
	await expect(page.locator('main a.back').first()).toHaveText('← Make');
});

/** The kit recipe made in the per-batch test; the kit-return test after it makes a kit from it. */
let kitRecipeId = '';

test('per-batch amounts: a kit prepped 3 times, measured across kits', async ({ page }) => {
	await signIn(page);
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Mk kit cookies');
	await page.getByLabel('Makes how many (yield)').fill('24');
	await addStage(page, 'Prep', 'Batches', undefined, { kit: true });
	await addStage(page, 'Mix', 'Batches');
	await finishedStage(page, /^3 Make · finished$/, 'Bake', 'Items', 'cookie');
	await line(page, 1, '1 Prep', '250', 'Mk flour');
	await line(page, 2, '2 Mix', '100', 'Mk butter');
	await stepIn(page, 1, '1 Prep', 'Sift');
	await saveRecipe(page);
	const id = page.url().split('/').pop()!;
	kitRecipeId = id;

	await page.goto(`/make/${id}/session?from=scratch&batches=3`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	const prep = page.getByRole('region', { name: '1 Prep' });
	const mix = page.getByRole('region', { name: '2 Mix' });
	const flour = (i: number) =>
		prep.getByRole('checkbox', { name: `250 g Mk flour, kit ${i} of 3` });

	// The kit stage starts on 1 batch, a box per kit; its step keeps one tick.
	await expect(prep.getByText('Amounts for 1 batch · 3 kits')).toBeVisible();
	const prepView = prep.getByRole('radiogroup', { name: 'Prep amounts' });
	await expect(prepView.getByRole('radio', { name: '1 batch' })).toBeChecked();
	for (const i of [1, 2, 3]) await expect(flour(i)).toBeVisible();
	await expect(prep.getByRole('checkbox', { name: 'Sift' })).toHaveCount(1);
	// Other stages start on the total.
	await expect(mix.getByRole('radio', { name: 'All 3' })).toBeChecked();
	await expect(mix.getByRole('checkbox', { name: '300 g Mk butter' })).toBeVisible();

	// Switching views keeps each view's ticks apart.
	await flour(2).check();
	await prepView.getByRole('radio', { name: 'All 3' }).check();
	await expect(prep.getByRole('checkbox', { name: '750 g Mk flour' })).not.toBeChecked();
	await prepView.getByRole('radio', { name: '1 batch' }).check();
	await expect(flour(2)).toBeChecked();
	await expect(flour(1)).not.toBeChecked();

	// A stage that isn't a kit can be shown per batch too.
	await mix.getByRole('radio', { name: '1 batch' }).check();
	await expect(mix.getByText('Amounts for 1 batch · 3 batches')).toBeVisible();
	await expect(mix.getByRole('checkbox', { name: '100 g Mk butter, batch 1 of 3' })).toBeVisible();

	// Saving a kit starts on one set per batch.
	await prep.getByRole('button', { name: 'Stop here - store Mk kit cookies - Prep' }).click();
	await expect(sheet(page).getByRole('radio', { name: 'One set per batch' })).toBeChecked();
	await sheet(page).getByRole('button', { name: 'Cancel' }).click();

	// Six kits on a phone: the boxes wrap and stay on screen.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`/make/${id}/session?from=scratch&batches=6`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	const boxes = prep.getByRole('checkbox', { name: /^250 g Mk flour, kit \d of 6$/ });
	await expect(boxes).toHaveCount(6);
	for (const b of await boxes.all()) {
		const r = (await b.boundingBox())!;
		expect(r.x).toBeGreaterThanOrEqual(0);
		expect(r.x + r.width).toBeLessThanOrEqual(390);
	}
});

test('a kit returns to stock from the lot sheet', async ({ page }) => {
	await signIn(page);
	await page.goto(`/make/${kitRecipeId}/session?from=scratch&batches=1`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Stop here - store Mk kit cookies - Prep' }).click();
	await sheet(page).locator('button[type="submit"]').click();
	await expect(toast(page)).toContainText('Stored');

	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk kit cookies - Prep', exact: true }).click();
	const open = page.getByRole('region', { name: 'Open lots' });
	await expect(open.getByText('Prep kit')).toHaveCount(1);
	await open.locator('li[id^="lot-"]').first().getByRole('link').first().click();
	await page.getByRole('dialog').getByRole('button', { name: 'Return to stock' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(open.getByText('Prep kit')).toHaveCount(0);
	await expect(page.getByText('Closed lots (1)')).toBeVisible();
	await page.getByText('Closed lots (1)').click();
	await expect(page.locator('li.closed-lot').first()).toContainText('Returned');
});

test("a made item's Edit page shows its measure as fixed text", async ({ page }) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	const measure = page.getByRole('region', { name: 'Measure' });
	await expect(measure).toContainText('Measured by');
	await expect(measure).toContainText(
		'Made items are measured the way their recipe stage stores them.'
	);
	await expect(measure.getByRole('combobox')).toHaveCount(0);
});

test('per-batch view gives a linked ingredient its amount per batch', async ({ page }) => {
	await signIn(page);
	await page.goto(`/make/${recipeIds.iced}/session?from=scratch&batches=3`);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	const decorate = page.getByRole('region', { name: '2 Decorate' });
	const icing = decorate.getByRole('group', { name: 'Mk icing' });
	await expect(icing).toContainText('750 g Mk icing');
	await expect(icing).not.toContainText('per batch');
	await decorate
		.getByRole('radiogroup', { name: 'Decorate amounts' })
		.getByRole('radio', { name: '1 batch' })
		.check();
	// The total stays (lots and batches below are for all of it), with the 1-batch amount beside it.
	await expect(icing.locator('.need')).toContainText('750 g Mk icing for all 3 (250 g per batch)');
});

test("a made item takes what's on hand", async ({ page }) => {
	await signIn(page);
	await page.goto('/inventory?kind=made');
	await page.getByRole('link', { name: 'Mk iced cookies', exact: true }).click();
	await page.getByRole('link', { name: "+ Add what's on hand" }).click();
	const sheet = page.getByRole('dialog', { name: "Add what's on hand" });
	await sheet.getByLabel('Amount (cookie)').fill('7');
	await sheet.getByRole('radio', { name: 'Freezer' }).check();
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(sheet).toHaveCount(0);
	const lot = page
		.getByRole('region', { name: 'Open lots' })
		.locator('li[id^="lot-"]')
		.filter({ hasText: '7 cookies' });
	await expect(lot).toHaveCount(1);
	await expect(lot).toContainText(/freezer/i);
});
