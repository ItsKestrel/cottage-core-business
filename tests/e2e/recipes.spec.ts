import { expect, test, type Locator, type Page } from '@playwright/test';
import { editorReady } from './editor';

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
	await page.getByLabel('Makes product').selectOption({ label: 'New product...' });
	await expect(page.getByLabel('Product name')).toHaveValue('Chocolate chip cookies');
	await page.getByLabel('Product name').fill('Chocolate chip cookie');
	await page.getByLabel('Price').fill('3.00');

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
	).toHaveText('During baking');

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
	await viewButton(page, 'Grouped').click();
	await expect(page.getByRole('heading', { name: '1: Dry mix' })).toBeVisible();
	await expect(page.getByRole('heading', { name: '2: Sugar' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'During baking' })).toBeVisible();
	await viewButton(page, 'List').click();
	await expect(
		page.getByRole('link', { name: 'Chocolate chip cookie', exact: true })
	).toBeVisible();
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
	await expect(panel).toContainText('Margin');
	await expect(
		page.getByText(/Makes 24 · Product: Chocolate chip cookie \(\$3\.00\)/)
	).toBeVisible();

	const h1 = await page.getByRole('heading', { level: 1 }).boundingBox();
	const side = await panel.boundingBox();
	expect(side!.x).toBeGreaterThan(h1!.x + h1!.width);

	const list = viewButton(page, 'List');
	const grouped = viewButton(page, 'Grouped');
	await expect(list).toHaveAttribute('aria-pressed', 'true');
	const rows = page.getByRole('list', { name: 'Ingredients' }).getByRole('listitem');
	await expect(rows.first()).toContainText('500 g');
	await expect(rows.first()).toContainText('Flour, all-purpose');
	await expect(rows.first()).toContainText('1: Dry mix');
	await expect(rows.nth(2)).toContainText('During baking');

	// Row order matches the editor: amount, unit, item, container badge, cost (rightmost).
	const first = rows.first();
	const nameBox = await first.locator('.name').boundingBox();
	const badgeBox = await first.locator('.ctr').boundingBox();
	const costBox = await first.locator('.cost').boundingBox();
	expect(badgeBox!.x).toBeGreaterThan(nameBox!.x);
	expect(costBox!.x).toBeGreaterThan(badgeBox!.x);

	await grouped.click();
	await expect(grouped).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('heading', { level: 3, name: /Dry mix/ })).toBeVisible();
	await expect(page.getByRole('heading', { name: '1: Dry mix' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'During baking' })).toBeVisible();
	await page.reload();
	await expect(page.locator('.recipe-page')).toHaveAttribute('data-hydrated', 'true');
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('heading', { level: 3, name: /Dry mix/ })).toBeVisible();
	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');

	await expect(panel.getByRole('button', { name: 'Bake' })).toBeVisible();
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
	await first.getByLabel('Amount').focus();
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
	await expect(page.getByLabel('Makes product')).toBeFocused();

	const first = ingredient(page, 1);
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

	// The same in a Grouped heading.
	await viewButton(page, 'Grouped').click();
	await page.getByLabel('Container 1 name').focus();
	await page.keyboard.press('Enter');
	await expect(containerCell(ingredient(page, 1))).toBeFocused();
	await viewButton(page, 'List').click();

	await expect(page).toHaveURL(/\/recipes\/new$/);
	expect(posts).toEqual([]);

	await first.getByLabel('Amount').focus();
	await page.keyboard.press('Control+Enter');
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter key bars');
	await expect(
		page.getByRole('list', { name: 'Ingredients' }).getByRole('listitem').first()
	).toContainText('1: Dry mix');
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
	const product = page.getByLabel('Makes product');
	// The first keystroke never shrinks a field and moves the rest of the line.
	const xOf = async (l: Locator) => (await l.boundingBox())!.x;
	const productX = await xOf(product);
	await yieldField.pressSequentially('2');
	expect(Math.abs((await xOf(product)) - productX)).toBeLessThanOrEqual(1);
	await yieldField.pressSequentially('4');
	await expect(yieldField).toHaveValue('24');
	await product.selectOption({ label: 'New product...' });
	expect((await product.evaluate(style)).border).toBe('0px');
	const productName = page.getByLabel('Product name');
	const price = page.getByLabel('Price');
	await productName.fill('');
	const priceX = await xOf(price);
	await productName.pressSequentially('I');
	expect(Math.abs((await xOf(price)) - priceX)).toBeLessThanOrEqual(1);
	await productName.fill('In place bar');
	await price.fill('0.05');

	// The live margin uses the settings' warning threshold (30%).
	const first = ingredient(page, 1);
	await first.getByLabel('Amount').fill('500');
	await pickItem(first, 'Flour, all-purpose');
	await expect(summary(page)).toContainText('Low margin');
	// A half-typed price is not money yet: no margin, and the page stays alive.
	await price.fill('3.x');
	await expect(summary(page)).toContainText('Margin -');
	await expect(summary(page)).not.toContainText('Low margin');
	await price.fill('3.00');
	await expect(summary(page)).toContainText('Margin');
	await expect(summary(page)).not.toContainText('Low margin');

	// A refused save keeps everything typed in the header and shows the error under it.
	await yieldField.fill('');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(yieldField).toHaveAccessibleDescription(
		'Yield must be a whole number from 1 to 10000'
	);
	await expect(yieldField).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(/\/recipes\/new$/);
	await expect(nameField).toHaveValue('In place bars');
	await expect(product.locator('option:checked')).toHaveText('New product...');
	await expect(page.getByLabel('Product name')).toHaveValue('In place bar');
	await expect(page.getByLabel('Price')).toHaveValue('3.00');

	await yieldField.fill('24');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('In place bars');
	await expect(page.getByText(/Makes 24 · Product: In place bar \(\$3\.00\)/)).toBeVisible();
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
	await page.getByRole('button', { name: 'Add packaging' }).click();
	await page.mouse.move(0, 0);
	const per = page.getByRole('group', { name: 'Packaging 1' }).getByRole('combobox', {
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
	await expect(page.getByRole('button', { name: 'Add packaging' })).toHaveText('+ add packaging');
	await expect(page.getByRole('button', { name: 'Add extra' })).toHaveText('+ add extra');

	await add.click();
	await expect(ingredient(page, 2).getByLabel('Amount')).toBeFocused();

	await containerCell(ingredient(page, 2)).focus();
	await page.keyboard.press('Enter');
	await expect(ingredient(page, 3)).toBeVisible();
	await expect(ingredient(page, 3).getByLabel('Amount')).toBeFocused();
	await expect(ingredient(page, 4)).toHaveCount(0);

	await viewButton(page, 'Grouped').click();
	const oven = ingredientGroup(page, 'During baking');
	const groupAdd = oven.getByRole('button', { name: 'Add ingredient to During baking' });
	await expect(groupAdd).toHaveText('+ add ingredient');
	expect(await groupAdd.evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
	await viewButton(page, 'List').click();
});

test('the editor has the side panel beside the card', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await editorReady(page);
	await expect(page.getByLabel('Makes product').locator('option:checked')).toHaveText(
		'Chocolate chip cookie ($3.00)'
	);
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
	await expect(badge.locator('option:checked')).toHaveText('During baking');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.getByLabel('Container 1 name')).toHaveCount(0);
	await expect(badge.locator('option:checked')).toHaveText('During baking');
	await expect(badge).toBeFocused();
	// Picking it on purpose still works.
	await badge.selectOption({ label: 'New container...' });
	await expect(page.getByLabel('Container 1 name')).toBeFocused();
});

test('containers are assigned from the badge and removing one sends its rows to during baking', async ({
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
	await expect(one.locator('option:checked')).toHaveText('During baking');
	await expect(two.locator('option:checked')).toHaveText('During baking');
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
const ingredientGroup = (page: Page, name: string) =>
	page.getByRole('group', { name, exact: true });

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
		await expect(containerCell(second).locator('option:checked')).toHaveText('During baking');
	};

	await viewButton(page, 'Grouped').click();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'false');
	const dry = ingredientGroup(page, 'Container 1: Dry mix');
	await expect(dry.getByLabel('Container 1 name')).toHaveValue('Dry mix');
	await expect(dry.getByRole('group', { name: 'Ingredient 1', exact: true })).toBeVisible();
	await expect(dry.getByRole('group', { name: 'Ingredient 2', exact: true })).toHaveCount(0);
	const oven = ingredientGroup(page, 'During baking');
	await expect(oven.getByRole('group', { name: 'Ingredient 2', exact: true })).toBeVisible();
	// The headings replace the strip, so each name input appears once.
	await expect(page.getByLabel('Container 1 name')).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'Add container' })).toBeVisible();
	await kept();

	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await expect(ingredientGroup(page, 'During baking')).toHaveCount(0);
	await kept();

	// The last choice is remembered on this device.
	await page.reload();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await viewButton(page, 'Grouped').click();
	await page.reload();
	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(ingredientGroup(page, 'During baking')).toBeVisible();
	await viewButton(page, 'List').click();
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
});

test('typing before the page is live stays in List even when Grouped is remembered', async ({
	page,
	context
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await context.addInitScript(() => {
		try {
			localStorage.setItem('recipeEditorView', 'grouped');
		} catch {
			// Storage blocked: nothing to set.
		}
	});
	// Hold the page's scripts back so the typing lands before hydration.
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/recipes/new', { waitUntil: 'domcontentloaded' });
	const first = ingredient(page, 1);
	await itemCell(first).click();
	await page.keyboard.type('Vanila');
	release();
	await page.waitForLoadState('networkidle');
	await page.unroute('**/_app/**/*.js');

	await expect(itemCell(first)).toHaveValue('Vanila');
	await expect(viewButton(page, 'List')).toHaveAttribute('aria-pressed', 'true');
	await expect(itemCell(first)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(itemCell(first)).toHaveValue('Vanila');
	await expect(first.getByText('New item', { exact: true })).toBeVisible();
	// The stored choice was left alone.
	expect(await page.evaluate(() => localStorage.getItem('recipeEditorView'))).toBe('grouped');
});

test('grouped view adds rows to a group and shows errors under the right row', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	const editUrl = `${page.url()}/edit`;
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await viewButton(page, 'Grouped').click();

	const dry = ingredientGroup(page, 'Container 1: Dry mix');
	await dry.getByRole('button', { name: 'Add ingredient to 1: Dry mix' }).click();
	// Named by list position: after flour, sugar and chips.
	const added = dry.getByRole('group', { name: 'Ingredient 4', exact: true });
	await expect(added.getByLabel('Amount')).toBeFocused();
	await expect(containerCell(added).locator('option:checked')).toHaveText('1: Dry mix');
	await pickItem(added, 'Sugar');
	await added.getByLabel('Amount').fill('0');
	await page.getByRole('button', { name: 'Save recipe' }).click();

	const error = added.getByRole('alert');
	await expect(error).toHaveText('Amount must be greater than 0');
	await expect(dry.getByRole('alert')).toHaveCount(1);
	const amountBox = await added.getByLabel('Amount').boundingBox();
	const errorBox = await error.boundingBox();
	expect(errorBox!.y).toBeGreaterThan(amountBox!.y);
	await expect(added.getByLabel('Amount')).toHaveAttribute('aria-invalid', 'true');
	await expect(page).toHaveURL(editUrl);

	await expect(viewButton(page, 'Grouped')).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chocolate chip cookies');
	await expect(dry.getByRole('group', { name: 'Ingredient 1', exact: true })).toBeVisible();
	await expect(ingredient(page, 1).getByLabel('Amount')).toHaveValue('500');
	await expect(itemCell(ingredient(page, 1))).toHaveValue('Flour, all-purpose');
	await expect(
		ingredientGroup(page, 'Container 2: Sugar').getByRole('group', {
			name: 'Ingredient 2',
			exact: true
		})
	).toBeVisible();
	await expect(
		ingredientGroup(page, 'During baking').getByRole('group', {
			name: 'Ingredient 3',
			exact: true
		})
	).toBeVisible();
	await expect(itemCell(added)).toHaveValue('Sugar');
	await expect(added.getByLabel('Amount')).toHaveValue('0');

	await page
		.getByRole('textbox', { name: /^Method/ })
		.fill('Cream the butter and sugar\n\n   Fold in the chips  ');
	const preview = page.getByRole('list', { name: 'Method preview' });
	await expect(preview.getByRole('listitem')).toHaveText([
		'Cream the butter and sugar',
		'Fold in the chips'
	]);

	// Changing a badge moves the row to its new group, and focus stays on its badge.
	await containerCell(ingredient(page, 3)).selectOption({ label: '2: Sugar' });
	const moved = ingredientGroup(page, 'Container 2: Sugar').getByRole('group', {
		name: 'Ingredient 3',
		exact: true
	});
	await expect(containerCell(moved)).toBeFocused();
	await expect(containerCell(moved).locator('option:checked')).toHaveText('2: Sugar');

	await added.getByRole('button', { name: 'Remove ingredient 4' }).click();
	await expect(ingredient(page, 4)).toHaveCount(0);
	await viewButton(page, 'List').click();
	await expect(preview).toHaveCount(0);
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
	await expect(
		page.getByRole('list', { name: 'Ingredients' }).getByRole('listitem').first().locator('.rc-tag')
	).toHaveText('Add how much 1 cup weighs');
	await expect(page.getByText('Cost incomplete').first()).toBeVisible();

	await page.getByRole('button', { name: 'Dismiss' }).click();
	await expect(page.getByText('check before baking')).toHaveCount(0);
	await expect(beforeYouBake(page)).toContainText(FLOUR_CUP);

	await beforeYouBake(page).getByRole('link', { name: FLOUR_CUP }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Flour, all-purpose' })).toBeVisible();
	await page.getByLabel('1 cup weighs (g)').fill('120');
	const saved = page.waitForResponse((r) => r.url().includes('/save') && r.ok());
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
	await page.getByLabel('Price').fill('0.25');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
	await expect(page.getByLabel('Price')).toHaveValue('0.25');

	await page.goto('/products');
	await expect(page.getByRole('link', { name: /Chocolate chip cookie/ })).toContainText(
		'Low margin'
	);

	await page.getByRole('link', { name: /Chocolate chip cookie/ }).click();
	await page.getByLabel('Price').fill('3.00');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
	await page.goto('/products');
	const back = page.getByRole('link', { name: /Chocolate chip cookie/ });
	await expect(back).toContainText('$3.00');
	await expect(back).not.toContainText('Low margin');
});

test('an ingredient with no cost marks the cost incomplete', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/inventory/new', { waitUntil: 'networkidle' });
	// A typed name survives changing Measured by.
	await page.getByLabel('Name', { exact: true }).fill('Vanilla');
	await page.getByLabel('Measured by').selectOption('volume');
	await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Vanilla');
	await page.getByRole('combobox', { name: 'Unit' }).selectOption('tsp');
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
	).toHaveText('During baking');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(recipeUrl);

	const line = page
		.getByRole('list', { name: 'Ingredients' })
		.getByRole('listitem')
		.filter({ hasText: 'Vanilla' });
	await expect(line).toContainText('No cost yet');
	await expect(page.getByText('Cost incomplete').first()).toBeVisible();

	await page.goto('/products');
	await expect(page.getByRole('link', { name: /Chocolate chip cookie/ })).toContainText(
		'Cost incomplete'
	);
});

test('the baking view scales amounts and shows no money', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	const recipeUrl = page.url();
	await page.getByLabel('Batches').fill('2');
	await page.getByRole('button', { name: 'Bake', exact: true }).click();
	await expect(page).toHaveURL(/\/bake\/[0-9a-f-]{36}\?batches=2$/);

	const dry = page.getByRole('checkbox', { name: '1: Dry mix' });
	await expect(dry).toBeVisible();
	await expect(page.getByText('1000 g Flour, all-purpose')).toBeVisible();
	await expect(page.getByText(/makes 48/)).toBeVisible();
	expect(await page.locator('body').innerText()).not.toMatch(/\$\d/);
	// Only the baking view's own idle lock: the app's would ping app activity.
	await expect(page.locator('form[action="/lock"]')).toHaveCount(1);

	await dry.check();
	await page.reload();
	await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).toBeChecked();

	await page.getByRole('link', { name: 'Back to recipe' }).click();
	await expect(page).toHaveURL(recipeUrl);

	await page.goto(`${recipeUrl.replace('/recipes/', '/bake/')}?batches=100`);
	const toast = page.getByRole('status').filter({ hasText: 'Check before baking' });
	await expect(toast).toContainText('Short on Flour, all-purpose');
	await expect(beforeYouBake(page)).toContainText('Short on Flour, all-purpose');
	await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).not.toBeChecked();
});

test('a recipe photo shows on the recipe page and the baking view, and can be removed', async ({
	page
}) => {
	await signIn(page, 'Owner', 'correct horse');
	await openRecipe(page, 'Chocolate chip cookies');
	const recipeUrl = page.url();
	await page.getByLabel('Photo (optional)').setInputFiles('tests/e2e/fixtures/receipt.jpg');
	await page.getByRole('button', { name: 'Save photo' }).click();
	const img = page.getByRole('img', { name: /Photo of Chocolate chip cookies/ });
	await expect(img).toBeVisible();
	expect(await img.getAttribute('src')).toMatch(/\/recipes\/[0-9a-f-]{36}\/photo$/);

	const requested: string[] = [];
	page.on('request', (r) => requested.push(new URL(r.url()).pathname));
	await page.goto(`${recipeUrl.replace('/recipes/', '/bake/')}?batches=1`);
	const baked = page.getByRole('img', { name: /Photo of Chocolate chip cookies/ });
	await expect(baked).toBeVisible();
	expect(await baked.getAttribute('src')).toMatch(/^\/bake\/[0-9a-f-]{36}\/photo$/);
	expect(await baked.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
	// The baking view must stay in the baking area: an app-area request would lock a baker mid-bake.
	const bakeId = recipeUrl.split('/').pop();
	expect(requested).toContain(`/bake/${bakeId}/photo`);
	expect(requested.filter((p) => p.startsWith('/recipes') || p.startsWith('/products'))).toEqual(
		[]
	);
	page.removeAllListeners('request');

	await page.goto(recipeUrl);
	await page.getByRole('button', { name: 'Remove photo' }).click();
	await expect(page.getByRole('img', { name: /Photo of/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Save photo' })).toBeVisible();
});

test('the baking view outlasts the main auto-lock, and leaving it asks for the PIN', async ({
	page,
	browser
}) => {
	// The server's clock can't be faked, so this waits out a real 1-minute main auto-lock.
	test.setTimeout(150_000);
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/settings');
	await page.getByLabel('Auto-lock after (minutes)').fill('1');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	try {
		await openRecipe(page, 'Chocolate chip cookies');
		const recipeUrl = page.url();
		await page.goto(`${recipeUrl.replace('/recipes/', '/bake/')}?batches=1`);
		await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).toBeVisible();
		await expect(page.locator('main[data-sveltekit-preload-data="off"]')).toHaveCount(1);

		const appData: string[] = [];
		page.on('request', (r) => {
			const u = new URL(r.url());
			if (u.pathname.endsWith('__data.json') && !u.pathname.startsWith('/bake/'))
				appData.push(u.pathname);
		});

		await page.waitForTimeout(65_000);

		// Hovering or touching a link must not preload an app page: that would lock the session.
		const back = page.getByRole('link', { name: 'Back to recipe' });
		const ping = page.waitForResponse((r) => r.url().endsWith('/bake/keepalive'));
		await back.hover();
		await back.dispatchEvent('touchstart');
		expect((await ping).status()).toBe(204);
		await page.waitForTimeout(500);
		expect(appData).toEqual([]);
		await page.reload();
		await expect(page).toHaveURL(/\/bake\//);
		await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).toBeVisible();

		// Leaving checks the main auto-lock.
		await page.getByRole('link', { name: 'Back to recipe' }).click();
		await expect(page).toHaveURL(/\/unlock$/);
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Unlock' }).click();
		await expect(page).not.toHaveURL(/\/unlock$/);

		// A lock on a baking page returns to it after the PIN.
		await page.clock.install();
		await page.goto(`${recipeUrl.replace('/recipes/', '/bake/')}?batches=2`);
		await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).toBeVisible();
		await page.clock.fastForward('01:01:00');
		await expect(page).toHaveURL(/\/unlock\?returnTo=/);
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Unlock' }).click();
		await expect(page).toHaveURL(/\/bake\/[0-9a-f-]+\?batches=2$/);
		await expect(page.getByRole('checkbox', { name: '1: Dry mix' })).toBeVisible();
	} finally {
		// The page may be locked, so put the default back from a fresh sign-in.
		const fresh = await browser.newPage();
		try {
			await signIn(fresh, 'Owner', 'correct horse');
			await fresh.goto('/settings');
			await fresh.getByLabel('Auto-lock after (minutes)').fill('5');
			await fresh.getByRole('button', { name: 'Save' }).click();
			await expect(fresh.getByText('Saved.')).toBeVisible();
		} finally {
			await fresh.close();
		}
	}
});

test('products get stock by hand, freeze and thaw', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/products');
	await page.getByRole('link', { name: /^Chocolate chip cookie/ }).click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Chocolate chip cookie' })
	).toBeVisible();

	const add = page.locator('form[action="?/addStock"]');
	await add.getByLabel('Quantity').fill('12');
	await add.getByLabel('Cost each').fill('0.50');
	await add.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByText('Stock added.')).toBeVisible();
	await expect(page.getByText(/^Fresh 12 · Frozen 0/)).toBeVisible();

	const frz = page.locator('form[action="?/freeze"]');
	await frz.getByLabel('Quantity').fill('4');
	await frz.getByRole('button', { name: 'Freeze' }).click();
	await expect(page.getByText(/^Fresh 8 · Frozen 4/)).toBeVisible();

	await page.goto('/');
	const ready = page.getByRole('region', { name: 'Ready to sell' });
	await expect(ready.getByText('Chocolate chip cookie - 8 fresh · 4 frozen')).toBeVisible();

	await page.goto('/products');
	await expect(page.getByText('8 fresh · 4 frozen')).toBeVisible();
});
