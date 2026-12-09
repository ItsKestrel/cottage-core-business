import { expect, test, type Locator, type Page } from '@playwright/test';
import { editorReady } from './editor';
import { addStockByHand, expectStock } from './stock';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const ingredient = (page: Page, n: number) =>
	page.getByRole('group', { name: `Ingredient ${n}`, exact: true });
const itemCell = (row: Locator) => row.getByRole('combobox', { name: 'Item', exact: true });
const containerCell = (row: Locator) =>
	row.getByRole('combobox', { name: 'Container', exact: true });
const stageCell = (row: Locator) => row.getByRole('combobox', { name: 'Stage', exact: true });
const step = (page: Page, n: number) =>
	page
		.getByRole('group', { name: `Step ${n}`, exact: true })
		.getByRole('textbox', { name: `Step ${n}` });
const stageChip = (page: Page, name: RegExp) =>
	page.getByRole('group', { name: 'Stages' }).getByRole('button', { name });
const stageSettings = (page: Page) => page.getByRole('dialog', { name: /^Stage \d+ settings$/ });

/** Types the start of an item's name into a row's Item cell and picks it from the list. */
async function pickItem(row: Locator, name: string) {
	await editorReady(row.page());
	await itemCell(row).fill(name.slice(0, 4));
	await row.getByRole('option', { name, exact: true }).click();
	await expect(itemCell(row)).toHaveValue(name);
}
const summary = (page: Page) => page.getByRole('status', { name: 'Recipe cost' });
const sidePanel = (page: Page) => page.getByRole('complementary', { name: 'Cost and warnings' });
const beforeYouBake = (page: Page) => page.getByRole('region', { name: 'Before you bake' });
const FLOUR_CUP = 'Flour, all-purpose: Add how much 1 cup weighs to use volume units for this item';

async function openRecipe(page: Page, name: string) {
	await page.goto('/recipes');
	await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('a recipe with containers costs itself live and saves', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('link', { name: 'Recipes', exact: true }).first().click();
	await page.getByRole('link', { name: 'New recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/new$/);

	await page.getByLabel('Name', { exact: true }).fill('Chocolate chip cookies');
	await page.getByLabel('Makes how many (yield)').fill('24');

	await page.getByRole('button', { name: 'Add container' }).click();
	await expect(page.getByLabel('Container 1 name')).toBeFocused();
	await page.getByLabel('Container 1 name').fill('Dry mix');

	const flour = ingredient(page, 1);
	await pickItem(flour, 'Flour, all-purpose');
	await flour.getByLabel('Amount').fill('500');
	await flour.getByRole('combobox', { name: 'Unit' }).selectOption('g');
	await flour
		.getByRole('combobox', { name: 'Container', exact: true })
		.selectOption({ label: '1: Dry mix' });

	await page.getByRole('button', { name: 'Add ingredient' }).click();
	const sugar = ingredient(page, 2);
	await pickItem(sugar, 'Sugar');
	await sugar.getByLabel('Amount').fill('200');
	await sugar.getByRole('combobox', { name: 'Unit' }).selectOption('g');
	await sugar
		.getByRole('combobox', { name: 'Container', exact: true })
		.selectOption({ label: 'New container...' });
	await expect(page.getByLabel('Container 2 name')).toBeFocused();
	await page.getByLabel('Container 2 name').fill('Sugar');
	await expect(
		sugar.getByRole('combobox', { name: 'Container', exact: true }).locator('option:checked')
	).toHaveText('2: Sugar');

	await page.getByRole('button', { name: 'Add ingredient' }).click();
	const chips = ingredient(page, 3);
	await pickItem(chips, 'Chocolate chips');
	await chips.getByLabel('Amount').fill('12');
	await chips.getByRole('combobox', { name: 'Unit' }).selectOption('oz');
	await expect(
		chips.getByRole('combobox', { name: 'Container', exact: true }).locator('option:checked')
	).toHaveText('No container');

	await page.getByRole('button', { name: 'Add extra' }).click();
	const gas = page.getByRole('group', { name: 'Extra 1' });
	await gas.getByLabel('Description').fill('Oven gas');
	await gas.getByLabel('Cost').fill('0.50');

	// round(500*499/2267.96 + 200*320/1814.37 + 350 + 50) = round(110.01 + 35.27 + 350 + 50) = 545
	await expect(summary(page)).toContainText('Batch cost');
	await expect(summary(page)).toContainText('$5.45');

	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chocolate chip cookies');
	await expect(page.locator('.recipe-page')).toHaveAttribute('data-hydrated', 'true');
	const byStage = page.getByRole('region', { name: 'Recipe by stage' });
	await expect(byStage.getByRole('heading', { level: 2, name: '1 · Make' })).toBeVisible();
	await expect(byStage.getByRole('heading', { name: 'Dry mix' })).toBeVisible();
	await expect(byStage.getByRole('heading', { name: 'Sugar' })).toBeVisible();
	await expect(page.getByText('$5.45')).toBeVisible();
});

test('the recipe page is the recipe card with a side panel and a view switch', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await expect(page.locator('.recipe-page')).toHaveAttribute('data-hydrated', 'true');

	const panel = sidePanel(page);
	await expect(panel).toContainText('Batch cost');
	await expect(panel).toContainText('Per item');
	await expect(page.getByText('Makes 24', { exact: true })).toBeVisible();

	const h1 = await page.getByRole('heading', { level: 1 }).boundingBox();
	const side = await panel.boundingBox();
	expect(side!.x).toBeGreaterThan(h1!.x + h1!.width);

	const byStage = page.getByRole('region', { name: 'Recipe by stage' });
	const flour = byStage.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' });
	await expect(flour).toContainText('500 g');
	await expect(byStage.getByRole('heading', { level: 3, name: 'Dry mix' })).toBeVisible();
	// The view switch is gone: the card is always the recipe by stage.
	await expect(viewButton(page, 'List')).toHaveCount(0);
	await expect(viewButton(page, 'Grouped')).toHaveCount(0);

	await expect(panel.getByRole('link', { name: 'Make', exact: true })).toBeVisible();
	await expect(panel.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();

	await page.setViewportSize({ width: 390, height: 800 });
	await noSideScroll(page);
	const card = await page.locator('.recipe-card').boundingBox();
	const below = await panel.boundingBox();
	expect(below!.y).toBeGreaterThanOrEqual(card!.y + card!.height);
});

test('a whole recipe can be typed with the keyboard only', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	const first = ingredient(page, 1);
	// The stage badge is the row's first cell, as in the mockup; the amount comes next.
	await stageCell(first).focus();
	await page.keyboard.press('Tab');
	await expect(first.getByLabel('Amount')).toBeFocused();
	await page.keyboard.type('500');
	await page.keyboard.press('Tab');
	const unit = first.getByRole('combobox', { name: 'Unit' });
	await expect(unit).toBeFocused();
	await unit.press('g');
	await expect(unit).toHaveValue('g');
	await page.keyboard.press('Tab');
	await expect(itemCell(first)).toBeFocused();
	await page.keyboard.type('Flou');
	// Typing highlights the first match (Task 3 ruling), so Enter alone picks it;
	// ArrowDown here would move to "Add 'Flou' as a new item".
	await expect(page.getByRole('option', { name: 'Flour, all-purpose' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press('Enter');
	await expect(itemCell(first)).toHaveValue('Flour, all-purpose');
	// Enter picked the suggestion: no new row, and focus stays on this row.
	await expect(ingredient(page, 2)).toHaveCount(0);
	await expect(itemCell(first)).toBeFocused();
	// The unit typed before the item is kept, since flour can use it.
	await expect(unit).toHaveValue('g');

	await page.keyboard.press('Tab');
	await expect(containerCell(first)).toBeFocused();
	await page.keyboard.press('Enter');
	const second = ingredient(page, 2);
	await expect(second).toBeVisible();
	await expect(second.getByLabel('Amount')).toBeFocused();
	await page.keyboard.type('200');
	await expect(second.getByLabel('Amount')).toHaveValue('200');
	// round(500 * 499 / 2267.96) = 110
	await expect(summary(page)).toContainText('Batch cost');
	await expect(summary(page)).toContainText('$1.10');
	await expect(first.getByText('$1.10')).toBeVisible();

	// Typing an amount on a row with its item set changes the live batch cost.
	const before = await summary(page).innerText();
	await first.getByLabel('Amount').focus();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('1000');
	await expect(summary(page)).not.toHaveText(before);
	// round(1000 * 499 / 2267.96) = 220
	await expect(summary(page)).toContainText('$2.20');
});

test('an amount typed against the default unit keeps that unit when the item is picked', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	const first = ingredient(page, 1);
	const unit = first.getByRole('combobox', { name: 'Unit' });
	await first.getByLabel('Amount').focus();
	await page.keyboard.type('500');
	// Past the unit without touching it: it is still the default g.
	await page.keyboard.press('Tab');
	await expect(unit).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(itemCell(first)).toBeFocused();
	await page.keyboard.type('Flou');
	await expect(page.getByRole('option', { name: 'Flour, all-purpose' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press('Enter');
	await expect(itemCell(first)).toHaveValue('Flour, all-purpose');
	await expect(unit).toHaveValue('g');
	// round(500 * 499 / 2267.96) = 110
	await expect(first.getByText('$1.10')).toBeVisible();

	// With no amount typed, a picked item brings its own display unit.
	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const second = ingredient(page, 2);
	await pickItem(second, 'Flour, all-purpose');
	await expect(second.getByRole('combobox', { name: 'Unit' })).not.toHaveValue('g');
});

test('Enter outside the rows moves on instead of saving, and Ctrl+Enter saves', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	const posts: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST') posts.push(r.url());
	});

	const nameField = page.getByLabel('Name', { exact: true });
	await nameField.fill('Enter key bars');
	await nameField.press('Enter');
	await expect(page.getByLabel('Makes how many (yield)')).toBeFocused();
	await page.keyboard.type('6');
	await page.keyboard.press('Enter');
	const first = ingredient(page, 1);
	await expect(first.getByLabel('Amount')).toBeFocused();

	await first.getByLabel('Amount').fill('100');
	await pickItem(first, 'Sugar');
	await containerCell(first).selectOption({ label: 'New container...' });
	const ctrName = page.getByLabel('Container 1 name');
	await expect(ctrName).toBeFocused();
	await page.keyboard.type('Dry mix');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/recipes\/new$/);
	await expect(containerCell(first)).toBeFocused();
	await expect(containerCell(first).locator('option:checked')).toHaveText('1: Dry mix');

	// A container made from the Add container button has no row: Enter goes to Add ingredient.
	await page.getByRole('button', { name: 'Add container' }).click();
	await expect(page.getByLabel('Container 2 name')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: 'Add ingredient', exact: true })).toBeFocused();
	await page.getByRole('button', { name: 'Remove container 2' }).click();

	await expect(page).toHaveURL(/\/recipes\/new$/);
	expect(posts).toEqual([]);

	await first.getByLabel('Amount').focus();
	await page.keyboard.press('Control+Enter');
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter key bars');
	await expect(
		page
			.getByRole('region', { name: 'Recipe by stage' })
			.getByRole('heading', { level: 3, name: 'Dry mix' })
	).toBeVisible();
});

test('the editor header is edited in place on the card', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.mouse.move(0, 0);

	const nameField = page.getByLabel('Name', { exact: true });
	await expect(nameField).toHaveAttribute('placeholder', 'Recipe name');
	const style = (el: Element) => {
		const s = getComputedStyle(el);
		return { font: s.fontFamily, border: s.borderTopWidth, bg: s.backgroundColor };
	};
	const look = await nameField.evaluate(style);
	expect(look.font).toContain('Georgia');
	expect(look.border).toBe('0px');
	expect(look.bg).toBe('rgba(0, 0, 0, 0)');

	await nameField.fill('In place bars');
	const yieldField = page.getByLabel('Makes how many (yield)');
	// The first keystroke never shrinks the field.
	const widthOf = async (l: Locator) => (await l.boundingBox())!.width;
	const yieldWidth = await widthOf(yieldField);
	await yieldField.pressSequentially('2');
	expect(await widthOf(yieldField)).toBeGreaterThanOrEqual(yieldWidth - 1);
	await yieldField.pressSequentially('4');
	await expect(yieldField).toHaveValue('24');
	expect((await yieldField.evaluate(style)).border).toBe('0px');

	const first = ingredient(page, 1);
	await first.getByLabel('Amount').fill('500');
	await pickItem(first, 'Flour, all-purpose');
	// Margins are on products now, not on the recipe.
	await expect(summary(page)).not.toContainText('Margin');

	// A refused save keeps everything typed in the header and shows the error under it.
	await yieldField.fill('');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(yieldField).toHaveAccessibleDescription(
		'Yield must be a whole number from 1 to 10000'
	);
	await expect(yieldField).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(/\/recipes\/new$/);
	await expect(nameField).toHaveValue('In place bars');
	await expect(itemCell(first)).toHaveValue('Flour, all-purpose');

	await yieldField.fill('24');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('In place bars');
	await expect(page.getByText('Makes 24', { exact: true })).toBeVisible();
});

test('the grid dropdowns look like text', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.mouse.move(0, 0);
	const look = (el: Element) => {
		const s = getComputedStyle(el);
		return { appearance: s.appearance || s.webkitAppearance, bg: s.backgroundColor };
	};
	const unit = ingredient(page, 1).getByRole('combobox', { name: 'Unit' });
	expect(await unit.evaluate(look)).toEqual({ appearance: 'none', bg: 'rgba(0, 0, 0, 0)' });
	// Keyboard focus shows a ring.
	await ingredient(page, 1).getByLabel('Amount').focus();
	await page.keyboard.press('Tab');
	await expect(unit).toBeFocused();
	expect(
		await unit.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth))
	).toBeGreaterThan(0);
	// Blank rows say what goes where, in place of a header row.
	await expect(ingredient(page, 1).getByLabel('Amount')).toHaveAttribute('placeholder', 'qty');
	await expect(itemCell(ingredient(page, 1))).toHaveAttribute('placeholder', 'ingredient');
	await page.getByRole('button', { name: 'Add extra' }).click();
	await page.mouse.move(0, 0);
	const per = page.getByRole('group', { name: 'Extra 1' }).getByRole('combobox', {
		name: 'Per'
	});
	expect(await per.evaluate(look)).toEqual({ appearance: 'none', bg: 'rgba(0, 0, 0, 0)' });
});

test('the add control looks like a row and Enter on the last row still adds a row', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	const add = page.getByRole('button', { name: 'Add ingredient', exact: true });
	await expect(add).toContainText('+ add ingredient (or press Enter on the last row)');
	await expect(add).not.toHaveAttribute('data-grid-cell');
	expect(await add.evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
	await expect(page.getByRole('button', { name: 'Add extra' })).toHaveText('+ add extra');
	await expect(page.getByRole('button', { name: 'Add step' })).toHaveText('+ add step');
	// The packaging section moved to products.
	await expect(page.getByRole('button', { name: 'Add packaging' })).toHaveCount(0);
	await expect(page.getByLabel('Makes product')).toHaveCount(0);

	await add.click();
	await expect(ingredient(page, 2).getByLabel('Amount')).toBeFocused();

	await containerCell(ingredient(page, 2)).focus();
	await page.keyboard.press('Enter');
	await expect(ingredient(page, 3)).toBeVisible();
	await expect(ingredient(page, 3).getByLabel('Amount')).toBeFocused();
	await expect(ingredient(page, 4)).toHaveCount(0);
});

test('the editor has the side panel beside the card', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);
	const name = await page.getByLabel('Name', { exact: true }).boundingBox();
	const status = await summary(page).boundingBox();
	expect(status!.x).toBeGreaterThan(name!.x + name!.width);
	// Save sits under the panel.
	const save = await page.getByRole('button', { name: 'Save recipe' }).boundingBox();
	expect(save!.x).toBeGreaterThan(name!.x + name!.width);
	expect(save!.y).toBeGreaterThan(status!.y);
});

test('arrow keys on a closed badge never make a new container', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	const badge = containerCell(ingredient(page, 1));
	await badge.focus();
	await expect(badge.locator('option:checked')).toHaveText('No container');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.getByLabel('Container 1 name')).toHaveCount(0);
	await expect(badge.locator('option:checked')).toHaveText('No container');
	await expect(badge).toBeFocused();
	// Picking it on purpose still works.
	await badge.selectOption({ label: 'New container...' });
	await expect(page.getByLabel('Container 1 name')).toBeFocused();
});

test('containers are assigned from the badge and removing one takes its rows out of it', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	const [one, two, three] = [1, 2, 3].map((n) => containerCell(ingredient(page, n)));

	await one.selectOption({ label: 'New container...' });
	await expect(page.getByLabel('Container 1 name')).toBeFocused();
	await page.getByLabel('Container 1 name').fill('Dry mix');
	await expect(one.locator('option:checked')).toHaveText('1: Dry mix');
	await two.selectOption({ label: '1: Dry mix' });

	await page.getByRole('button', { name: 'Add container' }).click();
	await page.getByLabel('Container 2 name').fill('Sugar');
	await three.selectOption({ label: '2: Sugar' });

	await page.getByRole('button', { name: 'Remove container 1' }).click();
	await expect(one.locator('option:checked')).toHaveText('No container');
	await expect(two.locator('option:checked')).toHaveText('No container');
	// The one left renumbers, and its row follows.
	await expect(page.getByLabel('Container 1 name')).toHaveValue('Sugar');
	await expect(page.getByLabel('Container 2 name')).toHaveCount(0);
	await expect(three.locator('option:checked')).toHaveText('1: Sugar');
});

test('typed text that matches an item picks it, and anything else becomes a new item', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	const first = ingredient(page, 1);
	await itemCell(first).fill('sugar');
	await itemCell(first).press('Tab');
	await expect(itemCell(first)).toHaveValue('Sugar');
	await expect(first.getByText('New item', { exact: true })).toHaveCount(0);

	await page.getByRole('button', { name: 'Add ingredient' }).click();
	const second = ingredient(page, 2);
	await itemCell(second).fill('Vanila');
	await itemCell(second).press('Tab');
	await expect(itemCell(second)).toHaveValue('Vanila');
	await expect(second.getByText('New item', { exact: true })).toBeVisible();
});

const viewButton = (page: Page, name: 'List' | 'Grouped') =>
	page.getByRole('group', { name: 'Ingredients view' }).getByRole('button', { name, exact: true });
const byStageView = (page: Page) => page.getByRole('region', { name: 'Recipe by stage' });

test('switching views keeps everything typed, including unpicked item text', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await page.getByLabel('Name', { exact: true }).fill('Shortbread');
	const first = ingredient(page, 1);
	await first.getByLabel('Amount').fill('500');
	await first.getByRole('combobox', { name: 'Unit' }).selectOption('g');
	await pickItem(first, 'Flour, all-purpose');
	await containerCell(first).selectOption({ label: 'New container...' });
	await expect(page.getByLabel('Container 1 name')).toBeFocused();
	await page.getByLabel('Container 1 name').fill('Dry mix');
	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	// Typed but never picked: the cell still has focus when the view switches.
	await itemCell(ingredient(page, 2)).fill('Vanila');
	await expect(itemCell(ingredient(page, 2))).toBeFocused();

	const kept = async () => {
		await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Shortbread');
		await expect(first.getByLabel('Amount')).toHaveValue('500');
		await expect(first.getByRole('combobox', { name: 'Unit' })).toHaveValue('g');
		await expect(itemCell(first)).toHaveValue('Flour, all-purpose');
		await expect(containerCell(first).locator('option:checked')).toHaveText('1: Dry mix');
		await expect(page.getByLabel('Container 1 name')).toHaveValue('Dry mix');
		const second = ingredient(page, 2);
		await expect(itemCell(second)).toHaveValue('Vanila');
		await expect(second.getByText('New item', { exact: true })).toBeVisible();
		await expect(containerCell(second).locator('option:checked')).toHaveText('No container');
	};

	await viewButton(page, 'Grouped').click();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'false');
	// Grouped is a read-only preview by stage, with the container inside its stage.
	const byStage = byStageView(page);
	await expect(byStage.getByRole('heading', { level: 2, name: '1 · Make' })).toBeVisible();
	await expect(byStage.getByRole('heading', { level: 3, name: 'Dry mix' })).toBeVisible();
	await expect(byStage.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' })).toHaveText(
		/500\s*g\s*Flour, all-purpose/
	);
	await expect(byStage.getByRole('listitem').filter({ hasText: 'Vanila' })).toBeVisible();
	await expect(ingredient(page, 1)).toHaveCount(0);

	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await expect(byStageView(page)).toHaveCount(0);
	await kept();

	// The last choice is remembered on this device.
	await page.reload();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await viewButton(page, 'Grouped').click();
	await page.reload();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(byStageView(page)).toBeVisible();
	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
});

test('the editor opens in Grouped from the server after choosing it', async ({ page, context }) => {
	await signIn(page, 'Owner', 'correct horse');
	await editRecipe(page, 'Chocolate chip cookies');
	const url = page.url();
	await viewButton(page, 'Grouped').click();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await page.reload();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');

	// The server render itself is Grouped: the request shares the context's cookies.
	const html = await (await page.request.get(url)).text();
	expect(html).toMatch(/aria-pressed="true"[^>]*>\s*Grouped/);
	expect(html).not.toMatch(/aria-pressed="true"[^>]*>\s*List/);

	// An old remembered choice on this device moves to the cookie.
	await context.clearCookies({ name: 'recipeView' });
	await page.evaluate(() => localStorage.setItem('recipeEditorView', 'grouped'));
	await page.reload();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect
		.poll(async () => (await context.cookies()).map((c) => c.name))
		.toContain('recipeView');
	expect(await page.evaluate(() => localStorage.getItem('recipeEditorView'))).toBeNull();

	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
});

test('a refused save shows the error under its row and keeps every row and step', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	const editUrl = `${page.url()}/edit`;
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);

	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	// Named by list position: after flour, sugar and chips.
	const added = ingredient(page, 4);
	await expect(added.getByLabel('Amount')).toBeFocused();
	await pickItem(added, 'Sugar');
	await added.getByLabel('Amount').fill('0');
	await step(page, 1).fill('Cream the butter and sugar');
	await step(page, 1).press('Enter');
	await expect(step(page, 2)).toBeFocused();
	await page.keyboard.type('Fold in the chips');
	await page.getByRole('button', { name: 'Save recipe' }).click();

	const error = added.getByRole('alert');
	await expect(error).toHaveText('Amount must be greater than 0');
	await expect(page.getByRole('alert')).toHaveCount(1);
	const amountBox = await added.getByLabel('Amount').boundingBox();
	const errorBox = await error.boundingBox();
	expect(errorBox!.y).toBeGreaterThan(amountBox!.y);
	await expect(added.getByLabel('Amount')).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(editUrl);

	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chocolate chip cookies');
	await expect(ingredient(page, 1).getByLabel('Amount')).toHaveValue('500');
	await expect(itemCell(ingredient(page, 1))).toHaveValue('Flour, all-purpose');
	await expect(containerCell(ingredient(page, 2)).locator('option:checked')).toHaveText('2: Sugar');
	await expect(itemCell(added)).toHaveValue('Sugar');
	await expect(added.getByLabel('Amount')).toHaveValue('0');
	await expect(step(page, 1)).toHaveValue('Cream the butter and sugar');
	await expect(step(page, 2)).toHaveValue('Fold in the chips');

	// The steps are saved once the row is fixed.
	await added.getByRole('button', { name: 'Remove ingredient 4' }).click();
	await expect(ingredient(page, 4)).toHaveCount(0);
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(editUrl.replace(/\/edit$/, ''));
	await expect(page.getByText('Fold in the chips')).toBeVisible();
});

async function editRecipe(page: Page, name: string) {
	await openRecipe(page, name);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);
}

test('adds a stage and tags a row with it', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Staged shortbread');
	await page.getByLabel('Makes how many (yield)').fill('20');
	// A new recipe has one stage, Make, which is Finished.
	await expect(stageChip(page, /^1 Make · finished$/)).toBeVisible();

	await page.getByRole('button', { name: '+ add stage' }).click();
	const settings = stageSettings(page);
	await expect(settings.getByLabel('Name', { exact: true })).toBeFocused();
	await page.keyboard.type('Prep');
	// Enter in the settings closes them, back on the stage's chip.
	await page.keyboard.press('Enter');
	await expect(settings).toHaveCount(0);
	await expect(page).toHaveURL(/\/recipes\/new$/);
	// The new stage goes before the finished one.
	await expect(stageChip(page, /^1 Prep$/)).toBeFocused();
	await expect(stageChip(page, /^2 Make · finished$/)).toBeVisible();

	const flour = ingredient(page, 1);
	await flour.getByLabel('Amount').fill('500');
	await pickItem(flour, 'Flour, all-purpose');
	await expect(stageCell(flour).locator('option:checked')).toHaveText('2 Make');
	await stageCell(flour).selectOption({ label: '1 Prep' });
	await expect(stageCell(flour).locator('option:checked')).toHaveText('1 Prep');

	// Arrow keys on a closed stage badge never make a new stage.
	await stageCell(flour).focus();
	for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
	await expect(settings).toHaveCount(0);
	await expect(stageChip(page, /New stage/)).toHaveCount(0);
	await stageCell(flour).selectOption({ label: '1 Prep' });

	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const sugar = ingredient(page, 2);
	await sugar.getByLabel('Amount').fill('200');
	await pickItem(sugar, 'Sugar');
	await stageCell(sugar).selectOption({ label: '2 Make' });

	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);
	await expect(stageCell(ingredient(page, 1)).locator('option:checked')).toHaveText('1 Prep');
	await expect(stageCell(ingredient(page, 2)).locator('option:checked')).toHaveText('2 Make');
});

test('a new row takes the stage above', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await editRecipe(page, 'Staged shortbread');

	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const third = ingredient(page, 3);
	await expect(stageCell(third).locator('option:checked')).toHaveText('2 Make');
	await stageCell(third).selectOption({ label: '1 Prep' });
	// Enter on the last row adds a row, in the same stage.
	await containerCell(third).focus();
	await page.keyboard.press('Enter');
	await expect(ingredient(page, 4).getByLabel('Amount')).toBeFocused();
	await expect(stageCell(ingredient(page, 4)).locator('option:checked')).toHaveText('1 Prep');

	// Steps too: Enter in a step starts the next one, in the same stage.
	await stageCell(page.getByRole('group', { name: 'Step 1', exact: true })).selectOption({
		label: '1 Prep'
	});
	await step(page, 1).fill('Rub the butter into the flour');
	await step(page, 1).press('Enter');
	await expect(step(page, 2)).toBeFocused();
	await expect(
		stageCell(page.getByRole('group', { name: 'Step 2', exact: true })).locator('option:checked')
	).toHaveText('1 Prep');
	await expect(step(page, 1)).toHaveValue('Rub the butter into the flour');
});

test('pasting several lines into a step makes one step each', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await step(page, 1).focus();
	await step(page, 1).evaluate((el, text) => {
		const data = new DataTransfer();
		data.setData('text/plain', text);
		el.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
		);
	}, '1. Cream the butter\n2) Add the flour\n\n- Chill for an hour\n');
	await expect(step(page, 1)).toHaveValue('Cream the butter');
	await expect(step(page, 2)).toHaveValue('Add the flour');
	await expect(step(page, 3)).toHaveValue('Chill for an hour');
	await expect(step(page, 4)).toHaveCount(0);
	await expect(step(page, 3)).toBeFocused();
});

test('stage settings set unit and output name', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await editRecipe(page, 'Staged shortbread');

	await stageChip(page, /^1 Prep$/).click();
	const settings = stageSettings(page);
	await expect(settings).toHaveAccessibleName('Stage 1 settings');
	const stores = settings.getByRole('switch', { name: 'Stores something' });
	await expect(stores).not.toBeChecked();
	await expect(settings.getByLabel('Stored as')).toHaveCount(0);
	await stores.check();
	await settings.getByLabel('Counted in').selectOption({ label: 'Weight' });
	await settings.getByLabel('One batch makes', { exact: true }).fill('900');
	await expect(settings.getByLabel('One batch makes unit')).toHaveValue('g');
	const storedAs = settings.getByLabel('Stored as');
	await expect(storedAs).toHaveAttribute('placeholder', 'Staged shortbread - Prep');
	await storedAs.fill('Shortbread dough');
	await settings.getByRole('button', { name: 'Done' }).click();
	await expect(settings).toHaveCount(0);
	await expect(stageChip(page, /^1 Prep · stores$/)).toBeFocused();

	// The finished stage always stores.
	await stageChip(page, /^2 Make · finished$/).click();
	const finished = settings.getByRole('switch', { name: 'Stores something' });
	await expect(finished).toBeChecked();
	await expect(finished).toBeDisabled();
	await settings.getByLabel('Counted in').selectOption({ label: 'Items' });
	await settings.getByLabel('Item name').fill('cookie');
	await page.keyboard.press('Escape');
	await expect(settings).toHaveCount(0);

	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);
	await stageChip(page, /^1 Prep · stores$/).click();
	await expect(settings.getByRole('switch', { name: 'Stores something' })).toBeChecked();
	await expect(settings.getByLabel('Counted in').locator('option:checked')).toHaveText('Weight');
	await expect(settings.getByLabel('One batch makes', { exact: true })).toHaveValue('900');
	await expect(settings.getByLabel('Stored as')).toHaveValue('Shortbread dough');
});

test('grouped view shows stage sections with a Stores line', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await editRecipe(page, 'Staged shortbread');
	await stageCell(page.getByRole('group', { name: 'Step 1', exact: true })).selectOption({
		label: '1 Prep'
	});
	await step(page, 1).fill('Rub the butter into the flour');
	await step(page, 1).press('Enter');
	await stageCell(page.getByRole('group', { name: 'Step 2', exact: true })).selectOption({
		label: '2 Make'
	});
	await page.keyboard.type('Bake 20 minutes');

	await viewButton(page, 'Grouped').click();
	const byStage = byStageView(page);
	await expect(byStage.getByRole('heading', { level: 2 })).toHaveText(['1 · Prep', '2 · Make']);
	await expect(
		byStage.getByText('Stores → Shortbread dough · in g (1 batch = 900 g)')
	).toBeVisible();
	await expect(byStage.getByText('Finished → Staged shortbread · ready to package')).toBeVisible();
	await expect(
		byStage.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' })
	).toContainText('500');
	// Steps number on from stage to stage.
	await expect(byStage.locator('ol')).toHaveCount(2);
	await expect(byStage.locator('ol').nth(1)).toHaveAttribute('start', '2');
	await expect(byStage.locator('ol').nth(1)).toHaveText('Bake 20 minutes');
	// Read-only: no rows to type in.
	await expect(byStage.getByRole('textbox')).toHaveCount(0);

	await viewButton(page, 'List').click();
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
});

test('a made item from another recipe shows as linked with its ingredient count', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Shortbread bites');
	await page.getByLabel('Makes how many (yield)').fill('10');
	const dough = ingredient(page, 1);
	await dough.getByLabel('Amount').fill('450');
	await pickItem(dough, 'Shortbread dough');
	await expect(dough.getByRole('combobox', { name: 'Unit' })).toHaveValue('g');
	await expect(dough.getByText('(1 ingredient inside)')).toBeVisible();

	// It starts the recipe, so its chain is a dashed chip before this recipe's own stage,
	// whose number counts on from the linked stage.
	const bar = page.getByRole('group', { name: 'Stages' });
	await expect(bar.locator('.schip.link')).toHaveText(/Shortbread dough/);
	await expect(stageChip(page, /^2 Make · finished$/)).toBeVisible();
	await expect(stageCell(dough).locator('option:checked')).toHaveText('2 Make');

	await viewButton(page, 'Grouped').click();
	const linked = page.getByRole('group', { name: 'Linked recipe Staged shortbread' });
	await expect(linked).toContainText('Shortbread dough · 0.5 batches');
	await expect(linked.getByRole('heading', { level: 2, name: '1 · Prep' })).toBeVisible();
	// Its amounts are scaled to what this recipe needs: 450 g of a 900 g batch.
	await expect(
		linked.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' })
	).toContainText('250');
	await expect(linked).toContainText('Rub the butter into the flour');
	await expect(linked.getByText('Stores → Shortbread dough · in g')).toBeVisible();
	await expect(linked.getByRole('link', { name: 'Edit in its own recipe →' })).toHaveAttribute(
		'href',
		/^\/recipes\/[0-9a-f-]{36}$/
	);
	await expect(
		byStageView(page).getByRole('heading', { level: 2, name: '2 · Make' })
	).toBeVisible();

	await viewButton(page, 'List').click();
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
});

test('recipe card shows stages in order with the linked dough first', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Shortbread bites');
	await expect(page.locator('.recipe-page')).toHaveAttribute('data-hydrated', 'true');
	const card = page.locator('.recipe-card');

	// The chain comes first, in a dashed box, then this recipe's own stage.
	const linked = card.getByRole('group', { name: 'Linked recipe Staged shortbread' });
	await expect(linked).toContainText('Shortbread dough · 0.5 batches');
	await expect(linked.getByRole('heading', { level: 2, name: '1 · Prep' })).toBeVisible();
	await expect(
		linked.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' })
	).toContainText('250');
	await expect(linked.getByText('Stores → Shortbread dough · in g')).toBeVisible();
	await expect(linked.getByRole('link', { name: 'Edit in its own recipe →' })).toHaveAttribute(
		'href',
		/^\/recipes\/[0-9a-f-]{36}$/
	);
	const own = card.getByRole('heading', { level: 2, name: '2 · Make' });
	await expect(own).toBeVisible();
	expect((await linked.boundingBox())!.y).toBeLessThan((await own.boundingBox())!.y);
	await expect(card.getByText('Finished → Shortbread bites · ready to package')).toBeVisible();

	// The side panel keeps the money; the card has none per row, and no product or margin.
	const panel = sidePanel(page);
	await expect(panel).toContainText('Batch cost');
	await expect(panel).toContainText('Per item');
	await expect(panel).not.toContainText('Margin');
	await expect(card.getByRole('button', { name: 'List' })).toHaveCount(0);
});

test('Make link opens the Make starting screen', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Shortbread bites');
	await sidePanel(page).getByRole('link', { name: 'Make', exact: true }).click();
	await expect(page).toHaveURL(/\/make\/[0-9a-f-]{36}\?back=/);
});

test('a link in a later stage sits inside it and takes no stage number', async ({ page }) => {
	// Wide enough for one-line rows; narrower sections put the stage on a second line.
	await page.setViewportSize({ width: 1400, height: 900 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Iced bites');
	await page.getByRole('button', { name: '+ add stage' }).click();
	await page.keyboard.type('Prep');
	await page.keyboard.press('Enter');

	const flour = ingredient(page, 1);
	await stageCell(flour).selectOption({ label: '1 Prep' });
	await flour.getByLabel('Amount').fill('100');
	await pickItem(flour, 'Flour, all-purpose');
	// The stage badge is the row's leftmost cell, as in the mockup.
	const badgeBox = await stageCell(flour).boundingBox();
	const amountBox = await flour.getByLabel('Amount').boundingBox();
	expect(badgeBox!.x).toBeLessThan(amountBox!.x);

	await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const dough = ingredient(page, 2);
	// The new row starts in Prep (the row above); it goes in Make before the item is picked.
	await stageCell(dough).selectOption({ label: '2 Make' });
	await dough.getByLabel('Amount').fill('450');
	await pickItem(dough, 'Shortbread dough');

	// Not a chain: no dashed chip, and Make keeps its number.
	const bar = page.getByRole('group', { name: 'Stages' });
	await expect(bar.locator('.schip.link')).toHaveCount(0);
	await expect(stageChip(page, /^2 Make · finished$/)).toBeVisible();
	await expect(stageCell(dough).locator('option:checked')).toHaveText('2 Make');
	await expect(dough.getByText(/ingredients? inside/)).toHaveCount(0);

	await viewButton(page, 'Grouped').click();
	const byStage = byStageView(page);
	await expect(byStage.getByRole('heading', { level: 2 })).toHaveText(['1 · Prep', '2 · Make']);
	const linked = byStage.getByRole('group', { name: 'Linked recipe Staged shortbread' });
	await expect(linked).toContainText('450 g Shortbread dough · from on hand, or make it:');
	await expect(linked.getByRole('heading', { level: 3, name: 'Prep' })).toBeVisible();
	await expect(
		linked.getByRole('listitem').filter({ hasText: 'Flour, all-purpose' })
	).toContainText('250');
	// It comes after the Make heading, inside that stage.
	const makeBox = await byStage.getByRole('heading', { level: 2, name: '2 · Make' }).boundingBox();
	expect((await linked.boundingBox())!.y).toBeGreaterThan(makeBox!.y);
	await viewButton(page, 'List').click();
});

test('cannot remove a stage that still has lines', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await editRecipe(page, 'Staged shortbread');
	await stageChip(page, /^1 Prep/).click();
	const settings = stageSettings(page);
	await settings.getByRole('button', { name: 'Remove stage' }).click();
	await expect(settings.getByRole('alert')).toHaveText('Move its lines to another stage first');
	await expect(stageChip(page, /^1 Prep/)).toBeVisible();

	// An empty stage can be moved and removed.
	await page.getByRole('button', { name: '+ add stage' }).click();
	await expect(settings).toHaveAccessibleName('Stage 2 settings');
	await expect(stageChip(page, /^3 Make · finished$/)).toBeVisible();
	await settings.getByRole('button', { name: 'Move earlier' }).click();
	await expect(settings).toHaveAccessibleName('Stage 1 settings');
	await expect(stageChip(page, /^2 Prep/)).toBeVisible();
	await settings.getByRole('button', { name: 'Remove stage' }).click();
	await expect(settings).toHaveCount(0);
	await expect(stageChip(page, /New stage/)).toHaveCount(0);
	await expect(stageChip(page, /^1 Prep/)).toBeVisible();
	await expect(stageChip(page, /^2 Make · finished$/)).toBeVisible();
});

test('the cost summary stays in view while a long recipe scrolls', async ({ page }) => {
	await page.setViewportSize({ width: 1200, height: 700 });
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	for (let i = 0; i < 12; i++)
		await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	await expect(ingredient(page, 15)).toBeVisible();

	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
	const box = await summary(page).boundingBox();
	expect(box).not.toBeNull();
	expect(box!.y).toBeGreaterThanOrEqual(0);
	expect(box!.y + box!.height).toBeLessThanOrEqual(700);
});

test('just under the summary column the Item cells stay wide enough to read', async ({ page }) => {
	await page.setViewportSize({ width: 960, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	const box = await itemCell(ingredient(page, 1)).boundingBox();
	expect(box).not.toBeNull();
	expect(box!.width).toBeGreaterThanOrEqual(200);
});

test('a unit with no conversion yet saves with a warning, and adding it clears the warning', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	const recipeUrl = page.url();

	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	const flour = ingredient(page, 1);
	await flour.getByLabel('Amount').fill('2');
	await flour.getByRole('combobox', { name: 'Unit' }).selectOption('cup');
	await expect(flour.locator('.warning')).toHaveText('Add how much 1 cup weighs');
	await expect(summary(page)).toContainText(FLOUR_CUP);
	await expect(summary(page)).toContainText(
		"Cost incomplete - Flour, all-purpose can't be costed yet"
	);

	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(recipeUrl);
	const toast = page.getByRole('status').filter({ hasText: 'check before baking' });
	await expect(toast).toContainText('Recipe saved - check before baking');
	await expect(toast).toContainText(FLOUR_CUP);
	await expect(beforeYouBake(page)).toContainText(FLOUR_CUP);
	await expect(page.getByText('Cost incomplete').first()).toBeVisible();

	await page.getByRole('button', { name: 'Dismiss' }).click();
	await expect(page.getByText('check before baking')).toHaveCount(0);
	await expect(beforeYouBake(page)).toContainText(FLOUR_CUP);

	// Conversions live on the item's Edit page, so the warning goes straight there.
	await beforeYouBake(page).getByRole('link', { name: FLOUR_CUP }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}\/edit$/);
	await expect(page.getByRole('link', { name: '← Flour, all-purpose' })).toBeVisible();
	await page.getByLabel('1 cup weighs (g)').fill('120');
	const saved = page.waitForResponse((r) => r.url().includes('/api/action') && r.ok());
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await saved;

	await page.goto(recipeUrl);
	await expect(sidePanel(page)).toContainText('Batch cost');
	await expect(page.getByText(FLOUR_CUP)).toHaveCount(0);
	await expect(page.getByText('Cost incomplete')).toHaveCount(0);

	// Back to the original amount, so later tests see it.
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await ingredient(page, 1).getByLabel('Amount').fill('500');
	await ingredient(page, 1).getByRole('combobox', { name: 'Unit' }).selectOption('g');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(recipeUrl);
	await expect(page.getByText('$5.45')).toBeVisible();
});

const noSideScroll = (page: Page) =>
	expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
		.toBeLessThanOrEqual(0);

test('a recipe can use an ingredient you have not bought yet', async ({ page }) => {
	// At phone width, so the editor, the recipe page and the toast must fit without side scrolling.
	await page.setViewportSize({ width: 375, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('Almond cookies');
	await page.getByLabel('Makes how many (yield)').fill('12');
	const line = ingredient(page, 1);
	await itemCell(line).fill('Almond extract');
	await line.getByRole('option', { name: "Add 'Almond extract' as a new item" }).click();
	await expect(line.getByText('New item', { exact: true })).toBeVisible();
	await line.getByLabel('Amount').fill('1');
	await line.getByRole('combobox', { name: 'Unit' }).selectOption('tsp');
	await expect(line.locator('.warning')).toHaveText('Short: have 0 tsp');
	await expect(summary(page)).toContainText('Short on Almond extract: need 1 tsp, have 0 tsp');

	await noSideScroll(page);

	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Almond cookies');
	await noSideScroll(page);
	const toast = page.getByRole('status').filter({ hasText: 'check before baking' });
	await expect(toast).toContainText('Short on Almond extract: need 1 tsp, have 0 tsp');

	await page.goto('/inventory');
	await expect(page.getByRole('link', { name: 'Almond extract', exact: true })).toBeVisible();
});

test('a new ingredient asks how it is bought and keeps the weight of a teaspoon', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await page.getByLabel('Name', { exact: true }).fill('Mahlab cookies');
	await page.getByLabel('Makes how many (yield)').fill('12');
	const line = ingredient(page, 1);
	await itemCell(line).fill('Mahlab');
	await line.getByRole('option', { name: "Add 'Mahlab' as a new item" }).click();
	await line.getByLabel('Amount').fill('2');
	await line.getByRole('combobox', { name: 'Unit' }).selectOption('tsp');
	await expect(line.getByText('How do you buy Mahlab?')).toBeVisible();
	await line.getByRole('button', { name: 'By weight (g)' }).click();
	await line.getByLabel('1 tsp weighs').fill('2');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}/);

	await page.goto('/inventory');
	await page.getByRole('link', { name: 'Mahlab', exact: true }).click();
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await expect(
		page.getByRole('group', { name: 'Measured by' }).getByRole('button', { name: 'Weight' })
	).toHaveAttribute('aria-pressed', 'true');
});

test('opening a saved recipe URL directly shows the toast once and drops saved', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Almond cookies');
	const recipeUrl = page.url();

	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});

	// A full page load, as after a save without JavaScript: replaceState runs during first hydration.
	await page.goto(`${recipeUrl}?saved=1`);
	const toast = page.getByRole('status').filter({ hasText: 'check before baking' });
	await expect(toast).toContainText('Short on Almond extract: need 1 tsp, have 0 tsp');
	await expect(page).toHaveURL(recipeUrl);
	expect(errors).toEqual([]);

	// A reload does not repeat it.
	await page.reload();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Almond cookies');
	await expect(page.getByText('check before baking')).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('an ingredient with no cost marks the cost incomplete', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new', { waitUntil: 'networkidle' });
	// A typed name survives changing Measured by.
	await page.getByLabel('Name', { exact: true }).fill('Vanilla');
	await page.getByLabel('Measured by').selectOption('volume');
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Vanilla');
	await page.getByLabel('Shown in').selectOption('tsp');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);

	await openRecipe(page, 'Chocolate chip cookies');
	const recipeUrl = page.url();
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await page.getByRole('button', { name: 'Add ingredient' }).click();
	const vanilla = ingredient(page, 4);
	await pickItem(vanilla, 'Vanilla');
	await vanilla.getByLabel('Amount').fill('1');
	await vanilla.getByRole('combobox', { name: 'Unit' }).selectOption('tsp');
	await expect(
		vanilla.getByRole('combobox', { name: 'Container', exact: true }).locator('option:checked')
	).toHaveText('No container');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(recipeUrl);

	await expect(page.getByText("Cost incomplete - Vanilla can't be costed yet")).toBeVisible();
});

test('a recipe photo shows on the recipe page and can be removed', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByLabel('Photo (optional)').setInputFiles('tests/e2e/fixtures/receipt.jpg');
	await page.getByRole('button', { name: 'Save photo' }).click();
	const img = page.getByRole('img', { name: /Photo of Chocolate chip cookies/ });
	await expect(img).toBeVisible();
	expect(await img.getAttribute('src')).toMatch(/\/recipes\/[0-9a-f-]{36}\/photo$/);

	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(page.getByRole('img', { name: /Photo of/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Save photo' })).toBeVisible();
});

test('products get stock by hand, freeze and thaw', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	// Recipes no longer make products (they link to them from the product, a later stage).
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Chocolate chip cookie');
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	await page.goto('/products');
	await page.getByRole('link', { name: /^Chocolate chip cookie/ }).click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Chocolate chip cookie' })
	).toBeVisible();

	await page.goto(page.url().split('?')[0] + '?tab=stock');
	await addStockByHand(page, 12, '0.50');
	await expectStock(page, 12, 0);

	await page.getByRole('button', { name: 'Freeze', exact: true }).click();
	const frz = page.getByRole('dialog', { name: 'Freeze' });
	await frz.getByLabel('How many?').fill('4');
	await frz.getByRole('button', { name: 'Freeze 4' }).click();
	await expectStock(page, 8, 4);

	await page.goto('/');
	const ready = page.getByRole('region', { name: 'Ready to sell' });
	await expect(ready.getByText('Chocolate chip cookie - 8 fresh · 4 frozen')).toBeVisible();

	await page.goto('/products');
	await expect(page.getByText('8 fresh · 4 frozen')).toBeVisible();
});

test('products show margin and flag a low one', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('link', { name: 'Products', exact: true }).first().click();
	await expect(page).toHaveURL(/\/products$/);
	const row = page.getByRole('link', { name: /Chocolate chip cookie/ });
	await expect(row).toContainText('$3.00');
	await expect(row).toContainText('Margin');
	await expect(row).not.toContainText('Low margin');

	await row.click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Chocolate chip cookie' })
	).toBeVisible();
	await page.getByRole('link', { name: 'Edit', exact: true }).first().click();
	await page.getByLabel('Price').fill('0.25');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

	await page.goto('/products');
	await expect(page.getByRole('link', { name: /Chocolate chip cookie/ })).toContainText(
		'Low margin'
	);

	await page.getByRole('link', { name: /Chocolate chip cookie/ }).click();
	await page.getByRole('link', { name: 'Edit', exact: true }).first().click();
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	await page.goto('/products');
	const back = page.getByRole('link', { name: /Chocolate chip cookie/ });
	await expect(back).toContainText('$3.00');
	await expect(back).not.toContainText('Low margin');
});

test('a product lists its contents and packaging, and they persist', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	// A packaging item with a cost.
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill('Kraft box');
	await page.getByRole('radio', { name: 'Packaging' }).check();
	await page.getByLabel('Measured by').selectOption('count');
	await page.getByLabel(/^On hand now/).fill('10');
	await page.getByLabel(/^Cost per/).fill('0.50');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page).not.toHaveURL(/\/inventory\/new/);

	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Shortbread box');
	await page.getByLabel('Price').fill('9.00');
	const contents = page.getByRole('region', { name: 'Contents' });
	const packaging = page.getByRole('region', { name: 'Packaging' });
	await contents.getByRole('button', { name: 'Add contents line' }).click();
	await contents.getByRole('combobox', { name: 'Contents item' }).fill('Shortbread d');
	await contents.getByRole('option', { name: 'Shortbread dough', exact: true }).click();
	await contents.getByLabel('Contents amount').fill('100');
	await contents.getByLabel('Contents unit').selectOption({ label: 'g' });
	await packaging.getByRole('button', { name: 'Add packaging line' }).click();
	await packaging.getByRole('combobox', { name: 'Packaging item' }).fill('Kraft');
	await packaging.getByRole('option', { name: 'Kraft box', exact: true }).click();
	// A second packaging row by Enter on the last row, then removed again.
	await packaging.getByLabel('Packaging amount').first().press('Enter');
	await expect(packaging.getByLabel('Packaging amount')).toHaveCount(2);
	await packaging.getByRole('button', { name: 'Remove line' }).last().click();
	await expect(packaging.getByLabel('Packaging amount')).toHaveCount(1);
	// A packaging item typed in that doesn't exist yet is made when the product saves.
	await packaging.getByRole('button', { name: 'Add packaging line' }).click();
	await packaging.getByRole('combobox', { name: 'Packaging item' }).last().fill('Cello bag');
	await packaging.getByRole('combobox', { name: 'Packaging item' }).last().press('Tab');
	await expect(packaging.getByText('New item')).toBeVisible();
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);

	await page.reload();
	await expect(page.locator('.tile').filter({ hasText: 'Cost' }).first()).toContainText('$');
	await page.getByRole('link', { name: 'Edit', exact: true }).first().click();
	await expect(contents.getByLabel('Contents amount')).toHaveValue('100');
	await expect(contents.getByLabel('Contents unit')).toHaveValue('g');
	await expect(contents.getByRole('combobox', { name: 'Contents item' })).toHaveValue(
		'Shortbread dough'
	);
	await expect(packaging.getByLabel('Packaging amount')).toHaveCount(2);
	await expect(packaging.getByRole('combobox', { name: 'Packaging item' }).first()).toHaveValue(
		'Kraft box'
	);
	await expect(packaging.getByRole('combobox', { name: 'Packaging item' }).last()).toHaveValue(
		'Cello bag'
	);
});

test('a container with a very long name still fits its header at phone width', async ({ page }) => {
	await page.setViewportSize({ width: 400, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/recipes/new');
	await page.getByRole('button', { name: 'Add container' }).click();
	const nameInput = page.getByLabel('Container 1 name');
	expect((await nameInput.boundingBox())!.width).toBeGreaterThanOrEqual(30);
	const addButton = page.getByRole('button', { name: 'Add container' });
	const [buttonColor, accent] = await Promise.all([
		addButton.evaluate((el) => getComputedStyle(el).color),
		page.evaluate(() => {
			const probe = document.createElement('span');
			probe.style.color = 'var(--accent)';
			document.body.append(probe);
			const c = getComputedStyle(probe).color;
			probe.remove();
			return c;
		})
	]);
	expect(buttonColor).toBe(accent);
	await nameInput.fill('Q'.repeat(60));

	const header = page.locator('.rc-ctrs');
	const fits = await header.evaluate((el) => el.scrollWidth <= el.clientWidth);
	expect(fits).toBe(true);
	await expect(page.getByRole('button', { name: 'Remove container 1' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add container' })).toBeVisible();
});

test('a recipe gets a category, including a new one', async ({ page }) => {
	// Names are suffixed because archived names can't be reused later in the run.
	const [cookies, breads] = ['Cookies T2', 'Breads T2'];
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: '+ add category' }).click();
	const add = page.getByRole('dialog', { name: 'Add a category' });
	await add.getByLabel('Name', { exact: true }).fill(cookies);
	await add.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(add).toHaveCount(0);

	// An existing recipe takes the category, and the recipe page leads its meta line with it.
	await openRecipe(page, 'In place bars');
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);
	await page.getByLabel('Category', { exact: true }).selectOption({ label: cookies });
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByText(`${cookies} · Makes 24`, { exact: true })).toBeVisible();

	// Another recipe makes a new category from the select, and it lands last in Settings.
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);
	await page.getByLabel('Category', { exact: true }).selectOption({ label: '+ New category…' });
	await page.getByLabel('New category name').fill(breads);
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByText(`${breads} · Makes 24`, { exact: true })).toBeVisible();

	// An empty "+ New category…" box leaves the recipe's category alone.
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);
	await page.getByLabel('Category', { exact: true }).selectOption({ label: '+ New category…' });
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByText(`${breads} · Makes 24`, { exact: true })).toBeVisible();
	const recipeUrl = page.url();

	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	const listed = await page.locator('a.item .name').allTextContents();
	expect(listed.slice(-2)).toEqual([cookies, breads]);

	// Archive both, so later specs see no active categories.
	for (const name of [cookies, breads]) {
		await page.getByRole('link', { name: new RegExp(`^${name}( |$)`) }).click();
		const sheet = page.getByRole('dialog', { name, exact: true });
		await sheet.getByRole('button', { name: 'Archive' }).click();
		await expect(sheet).toHaveCount(0);
	}

	// An archived category still shows on its recipe, marked.
	await page.goto(recipeUrl);
	await expect(page.getByText(`${breads} (archived) · Makes 24`, { exact: true })).toBeVisible();
});

test('recipes page groups by category in your order', async ({ page }) => {
	// Names are suffixed because archived names can't be reused later in the run.
	const [breads, cookies] = ['Breads T3', 'Cookies T3'];
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	for (const name of [breads, cookies]) {
		await page.getByRole('link', { name: '+ add category' }).click();
		const add = page.getByRole('dialog', { name: 'Add a category' });
		await add.getByLabel('Name', { exact: true }).fill(name);
		await add.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(add).toHaveCount(0);
	}

	// One recipe in each, and the rest (other recipes exist) stay uncategorized.
	for (const [recipe, category] of [
		['In place bars', breads],
		['Chocolate chip cookies', cookies]
	]) {
		await openRecipe(page, recipe);
		await page.getByRole('link', { name: 'Edit' }).click();
		await editorReady(page);
		await page.getByLabel('Category', { exact: true }).selectOption({ label: category });
		await page.getByRole('button', { name: 'Save recipe' }).click();
		await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	}

	await page.goto('/recipes');
	await page.waitForLoadState('networkidle');
	await expect(page.locator('main h2')).toHaveText([
		new RegExp(`^${breads}`),
		new RegExp(`^${cookies}`),
		/^No category/
	]);
	await expect(page.locator('main h2').first()).toContainText('1 recipe');

	const chips = page.getByRole('navigation', { name: 'Categories' });
	await chips.getByRole('link', { name: cookies }).click();
	await expect(page).toHaveURL(/#cat-[0-9a-f-]{36}$/);

	// Archiving a category sends its recipes to No category.
	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: new RegExp(`^${cookies}( |$)`) }).click();
	const sheet = page.getByRole('dialog', { name: cookies, exact: true });
	await sheet.getByRole('button', { name: 'Archive' }).click();
	await expect(sheet).toHaveCount(0);

	await page.goto('/recipes');
	await expect(page.locator('main h2')).toHaveText([new RegExp(`^${breads}`), /^No category/]);
	await expect(
		page
			.locator('section', { has: page.getByRole('heading', { name: /^No category/ }) })
			.getByRole('link', { name: /^Chocolate chip cookies/ })
	).toBeVisible();

	// Archive the rest, so later specs see no active categories.
	await page.goto('/settings/recipe-categories');
	await page.waitForLoadState('networkidle');
	await page.getByRole('link', { name: new RegExp(`^${breads}( |$)`) }).click();
	const last = page.getByRole('dialog', { name: breads, exact: true });
	await last.getByRole('button', { name: 'Archive' }).click();
	await expect(last).toHaveCount(0);
});

test('ingredient rows go two-line when the section is middle-sized', async ({ page }) => {
	await page.setViewportSize({ width: 1000, height: 900 });
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);

	const section = page.locator('section.ing');
	const sectionWidth = (await section.boundingBox())!.width;
	expect(sectionWidth).toBeGreaterThanOrEqual(640);
	expect(sectionWidth).toBeLessThanOrEqual(735);

	const row = ingredient(page, 1);
	const item = (await itemCell(row).boundingBox())!;
	const stage = (await stageCell(row).boundingBox())!;
	expect(item.width).toBeGreaterThanOrEqual(300);
	// The stage sits on the second line, under the Item input.
	expect(stage.y).toBeGreaterThan(item.y + item.height);

	// Wide enough for one line again: stage and Item share a top.
	await page.setViewportSize({ width: 1400, height: 900 });
	const wideItem = (await itemCell(row).boundingBox())!;
	const wideStage = (await stageCell(row).boundingBox())!;
	// Same line: the badge is shorter than the input, so compare centres rather than tops.
	const centre = (b: { y: number; height: number }) => b.y + b.height / 2;
	expect(Math.abs(centre(wideStage) - centre(wideItem))).toBeLessThanOrEqual(4);
});

test('two-line rows keep 44px stage and container controls on touch, without overlap', async ({
	browser
}) => {
	const context = await browser.newContext({
		viewport: { width: 1000, height: 900 },
		hasTouch: true,
		isMobile: true
	});
	const page = await context.newPage();
	await signIn(page, 'Owner', 'correct horse');
	expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit' }).click();
	await editorReady(page);

	const row = ingredient(page, 1);
	const ing = (await page.locator('section.ing').boundingBox())!;
	expect(ing.width).toBeGreaterThanOrEqual(640);
	expect(ing.width).toBeLessThan(736);
	const stage = (await stageCell(row).boundingBox())!;
	const ctr = (await containerCell(row).boundingBox())!;
	const cost = (await row.locator('.cost').boundingBox())!;
	expect(stage.height).toBeGreaterThanOrEqual(44);
	expect(ctr.height).toBeGreaterThanOrEqual(44);
	expect(stage.x + stage.width).toBeLessThanOrEqual(ctr.x);
	expect(ctr.x + ctr.width).toBeLessThanOrEqual(cost.x);
	await context.close();
});
