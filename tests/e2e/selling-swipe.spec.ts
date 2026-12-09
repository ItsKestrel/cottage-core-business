import { expect, test, type Locator, type Page } from '@playwright/test';

// Runs just before selling.spec.ts (alphabetical, one worker), after foundation.spec.ts made Owner.
// It uses its own "Sw" products, makes no sales and enters no event, so later specs see nothing new
// but two tiles.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

async function openSelling(page: Page) {
	await signIn(page);
	await page.goto('/sell');
	await expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
}

const tile = (page: Page, name: string) =>
	page.locator('.grid').getByRole('button', { name: new RegExp(`^${name},`) });
const cart = (page: Page) => page.getByRole('region', { name: 'This sale' });
const lines = (page: Page) => cart(page).locator('li.swipe');
const total = (page: Page) => cart(page).locator('.tot');
const undoBar = (page: Page) => page.getByRole('status').filter({ hasText: /^Removed/ });

/** Press on the line's middle, move by (dx, dy) in steps, and let go. */
async function drag(page: Page, line: Locator, dx: number, dy: number) {
	const box = (await line.boundingBox())!;
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: 10 });
	await page.mouse.up();
}
const widthOf = async (line: Locator) => (await line.boundingBox())!.width;

async function product(page: Page, name: string, price: string) {
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill(price);
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
}

/** Two tarts and a muffin: $7.00. */
async function fillCart(page: Page) {
	await tile(page, 'Sw tart').click();
	await tile(page, 'Sw tart').click();
	await tile(page, 'Sw muffin').click();
	await expect(lines(page)).toHaveCount(2);
	await expect(total(page)).toContainText('$7.00');
}

test.beforeAll(async ({ browser }) => {
	const page = await browser.newPage();
	await signIn(page);
	await product(page, 'Sw tart', '2.00');
	await product(page, 'Sw muffin', '3.00');
	await page.close();
});

test('a long swipe removes the line, and Undo puts it back in its place', async ({ page }) => {
	await openSelling(page);
	await fillCart(page);
	const first = lines(page).first();
	await drag(page, first, -0.7 * (await widthOf(first)), 0);
	await expect(lines(page)).toHaveCount(1);
	await expect(lines(page).first()).toContainText('1 × Sw muffin');
	await expect(total(page)).toContainText('$3.00');
	// The drag did not also open the line sheet.
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(undoBar(page)).toContainText('Removed 2 Sw tart');

	const undo = undoBar(page).getByRole('button', { name: 'Undo' });
	expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await undo.click();
	await expect(lines(page)).toHaveCount(2);
	await expect(lines(page).first()).toContainText('2 × Sw tart');
	await expect(lines(page).nth(1)).toContainText('1 × Sw muffin');
	await expect(total(page)).toContainText('$7.00');
	await expect(undoBar(page)).toHaveCount(0);
});

test('a long swipe to the right removes the line too', async ({ page }) => {
	await openSelling(page);
	await fillCart(page);
	const last = lines(page).nth(1);
	await drag(page, last, 0.7 * (await widthOf(last)), 0);
	await expect(lines(page)).toHaveCount(1);
	await expect(lines(page).first()).toContainText('2 × Sw tart');
	await expect(total(page)).toContainText('$4.00');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(undoBar(page)).toContainText('Removed 1 Sw muffin');

	// A short swipe to the right springs back.
	const first = lines(page).first();
	await drag(page, first, 0.2 * (await widthOf(first)), 0);
	await expect(lines(page)).toHaveCount(1);
	await expect(first.locator('.ln')).not.toHaveAttribute('style', /translateX/);
});

test('a short swipe springs back, and a vertical drag leaves the line', async ({ page }) => {
	await openSelling(page);
	await fillCart(page);
	const first = lines(page).first();
	await drag(page, first, -0.2 * (await widthOf(first)), 0);
	await expect(lines(page)).toHaveCount(2);
	await expect(first.locator('.ln')).not.toHaveAttribute('style', /translateX/);
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await drag(page, first, -30, 80);
	await expect(lines(page)).toHaveCount(2);
	await expect(total(page)).toContainText('$7.00');
	await expect(undoBar(page)).toHaveCount(0);

	// Paying waits while a line is being dragged.
	const box = (await first.boundingBox())!;
	const card = cart(page).getByRole('button', { name: 'Card', exact: true });
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2, { steps: 5 });
	await expect(card).toBeDisabled();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
	await page.mouse.up();
	await expect(card).toBeEnabled();
	await expect(lines(page)).toHaveCount(2);
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// A tap still opens the line sheet.
	await first.click();
	await expect(page.getByRole('dialog', { name: 'Sw tart' })).toBeVisible();
});

test('the Undo bar goes after 5 seconds, or on the next cart change', async ({ page }) => {
	await openSelling(page);
	await fillCart(page);
	const first = lines(page).first();
	await drag(page, first, -0.7 * (await widthOf(first)), 0);
	await expect(undoBar(page)).toBeVisible();
	await page.waitForTimeout(5500);
	await expect(undoBar(page)).toHaveCount(0);

	await drag(page, lines(page).first(), -0.7 * (await widthOf(lines(page).first())), 0);
	await expect(undoBar(page)).toContainText('Removed 1 Sw muffin');
	await tile(page, 'Sw tart').click();
	await expect(undoBar(page)).toHaveCount(0);
});

test('an Other line swipes too, but the sale discount does not', async ({ page }) => {
	await openSelling(page);
	await tile(page, 'Sw muffin').click();
	await page
		.locator('.grid')
		.getByRole('button', { name: /^Other/ })
		.click();
	const other = page.getByRole('dialog', { name: 'Other' });
	await other.getByLabel('Amount').fill('4');
	await other.getByLabel(/Note/).fill('Sw tip');
	await other.getByRole('button', { name: 'Add' }).click();
	await cart(page).getByRole('button', { name: 'Discount', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Discount' });
	await sheet.getByLabel('Or type one').fill('$1');
	await sheet.getByRole('button', { name: 'Apply' }).click();
	await expect(total(page)).toContainText('$6.00');

	const discount = cart(page).locator('.ln.disc');
	await drag(page, discount, -0.7 * (await widthOf(discount)), 0);
	await expect(discount).toBeVisible();
	await expect(discount).not.toHaveAttribute('style', /translateX/);
	await expect(undoBar(page)).toHaveCount(0);
	// With a mouse the press is a click, which opens the discount sheet as before.
	const again = page.getByRole('dialog', { name: 'Discount' });
	if (await again.isVisible()) await again.getByRole('button', { name: 'Cancel' }).click();

	const tip = lines(page).filter({ hasText: 'Sw tip' });
	await drag(page, tip, -0.7 * (await widthOf(tip)), 0);
	await expect(lines(page)).toHaveCount(1);
	await expect(undoBar(page)).toContainText('Removed 1 Sw tip');
	await expect(total(page)).toContainText('$2.00');
});

test('Undo after swiping away the only line brings back the sale discount', async ({ page }) => {
	await openSelling(page);
	await tile(page, 'Sw muffin').click();
	await cart(page).getByRole('button', { name: 'Discount', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Discount' });
	await sheet.getByLabel('Or type one').fill('$1');
	await sheet.getByRole('button', { name: 'Apply' }).click();
	const discount = cart(page).locator('.ln.disc');
	await expect(discount).toContainText('-$1.00');
	await expect(total(page)).toContainText('$2.00');

	const only = lines(page).first();
	await drag(page, only, -0.7 * (await widthOf(only)), 0);
	await expect(lines(page)).toHaveCount(0);
	await expect(discount).toHaveCount(0);

	await undoBar(page).getByRole('button', { name: 'Undo' }).click();
	await expect(lines(page)).toHaveCount(1);
	await expect(discount).toContainText('Discount $1.00');
	await expect(discount).toContainText('-$1.00');
	await expect(total(page)).toContainText('$2.00');
});

test('on a phone, lines in the opened cart swipe away', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await openSelling(page);
	await tile(page, 'Sw tart').click();
	await tile(page, 'Sw muffin').click();
	await cart(page)
		.getByRole('button', { name: /^3 items|^2 items/ })
		.click();
	const first = lines(page).first();
	await expect(first).toBeVisible();
	await drag(page, first, -0.7 * (await widthOf(first)), 0);
	await expect(lines(page)).toHaveCount(1);
	const undo = undoBar(page).getByRole('button', { name: 'Undo' });
	await expect(undo).toBeVisible();
	expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	expect(fits, '/sell scrolls horizontally').toBe(true);
	await undo.click();
	await expect(lines(page)).toHaveCount(2);
});
