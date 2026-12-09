import { expect, test, type Page } from '@playwright/test';
import { addStockByHand, expectStock } from './stock';

// Runs after make.spec.ts (alphabetical, one worker), on the same data. It adds its own "Or"
// product, not for sale, so the selling specs' grids are unchanged; the order it saves stays
// for phone.spec.ts.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const steps = (page: Page) =>
	expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
const tile = (page: Page, name: string) =>
	page.locator('.grid').getByRole('button', { name: new RegExp(`^${name},`) });

function tomorrow(): string {
	const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('owner takes a custom order', async ({ page }) => {
	await signIn(page);
	// A product not for sale still shows on the order menu, with its fresh stock.
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Or cookie box');
	await page.getByLabel('Price').fill('12.00');
	await page.getByText('More: taxable, for sale, colour, sort order').click();
	await page.getByLabel('For sale').uncheck();
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	await page.goto(page.url().split('?')[0] + '?tab=stock');
	await addStockByHand(page, '5', '4.00');
	await expectStock(page, 5, 0);

	await page.goto('/');
	await page.getByRole('main').getByRole('link', { name: 'New order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/new$/);
	await steps(page);

	// 1 Customer: Next needs a name.
	const next = (to: string) => page.getByRole('button', { name: `Next: ${to}` });
	await expect(next('Items')).toBeDisabled();
	await page.getByLabel('Customer name').fill('Jane Order');
	await expect(page.getByRole('option', { name: '+ New customer "Jane Order"' })).toBeVisible();
	await next('Items').click();

	// 2 Items: two of the product and a custom item.
	await expect(tile(page, 'Or cookie box')).toContainText('5 in stock');
	await tile(page, 'Or cookie box').click();
	await tile(page, 'Or cookie box').click();
	await expect(tile(page, 'Or cookie box').locator('.ct')).toHaveText('2');
	await page.getByRole('button', { name: /^\+ Custom item/ }).click();
	const custom = page.getByRole('dialog', { name: 'Custom item' });
	await custom.getByLabel('What is it').fill('Name piping');
	await custom.getByLabel('Price each').fill('5.00');
	await custom.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(custom).toHaveCount(0);
	const panel = page.getByRole('region', { name: 'This order' });
	await expect(panel).toContainText('2 × Or cookie box');
	await expect(panel).toContainText('1 × Name piping');
	await expect(panel).toContainText('$29.00');

	// Tapping a line opens its sheet: the menu price shows under the price.
	await panel.getByRole('button', { name: /^2 × Or cookie box/ }).click();
	const line = page.getByRole('dialog', { name: 'Or cookie box' });
	await expect(line).toContainText('Menu price $12.00');
	await expect(line.getByLabel('How many')).toHaveValue('2');
	await line.getByRole('button', { name: 'Done' }).click();
	await expect(line).toHaveCount(0);
	await next('When').click();

	// 3 When: tomorrow at 2 PM, picked up.
	await page.getByLabel('Due date').fill(tomorrow());
	await page.getByRole('button', { name: '2 PM', exact: true }).click();
	await expect(page.getByRole('button', { name: '2 PM', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByRole('radio', { name: 'Pickup' }).check();
	await expect(page.getByText(/nothing else due that day|due that day/)).toBeVisible();
	await next('Review').click();

	// 4 Review: the summary, then Save order.
	const summary = page.getByRole('region', { name: 'Summary' });
	await expect(summary).toContainText('Jane Order');
	await expect(summary).toContainText('$29.00');
	await expect(summary).toContainText('2:00 PM · Pickup');
	await page.getByRole('button', { name: 'Save order', exact: true }).click();

	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^#\d+ Jane Order$/);
	const head = page.locator('.order-head');
	await expect(head.locator('.status')).toHaveText('New');
	await expect(head).toContainText('$29.00 due');
	const items = page.getByRole('region', { name: 'Items' });
	await expect(items).toContainText('2 × Or cookie box');
	await expect(items).toContainText('$29.00');
	const orderUrl = page.url();

	// The tabs are links, so a reload keeps the tab.
	await page.getByRole('link', { name: 'Kitchen' }).click();
	await expect(page).toHaveURL(/\?tab=kitchen$/);
	await page.reload();
	// Nothing on it comes from a recipe, so there is nothing to make or use.
	await expect(page.getByRole('region', { name: 'Batches' })).toContainText(
		'Nothing on this order is made from a recipe'
	);
	await expect(page.getByRole('region', { name: 'Ingredients still to use' })).toContainText(
		'No ingredients to use'
	);
	await page.getByRole('link', { name: 'Overview' }).click();

	// Status by hand.
	await page.getByRole('button', { name: 'Confirmed', exact: true }).click();
	await expect(head.locator('.status')).toHaveText('Confirmed');

	// Edit items opens the Items step; changing the count saves with the line's own price.
	await items.getByRole('link', { name: 'Edit' }).click();
	await expect(page).toHaveURL(/\/edit\?step=items$/);
	await steps(page);
	await tile(page, 'Or cookie box').click();
	await expect(page.getByRole('region', { name: 'This order' })).toContainText('$41.00');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page).toHaveURL(orderUrl);
	await expect(page.getByRole('region', { name: 'Items' })).toContainText('3 × Or cookie box');
	await expect(head).toContainText('$41.00 due');

	// The list shows it.
	await page.goto('/orders');
	const row = page.getByRole('link', { name: /#\d+ Jane Order/ });
	await expect(row).toBeVisible();
	await expect(row).toContainText('Confirmed');
	await expect(row).toContainText('$41.00');

	// A second order remembers the customer.
	await page.getByRole('link', { name: 'New order' }).click();
	await expect(page).toHaveURL(/\/orders\/new$/);
	await steps(page);
	await page.getByLabel('Customer name').fill('jane order');
	const suggestion = page.getByRole('option', { name: /^Jane Order/ });
	await expect(suggestion).toBeVisible();
	await suggestion.click();
	await expect(page.getByLabel('Customer name')).toHaveValue('Jane Order');

	// Leaving with a draft asks first.
	await page.getByRole('link', { name: 'Cancel' }).click();
	const discard = page.getByRole('dialog', { name: 'Discard this order?' });
	await expect(discard).toBeVisible();
	await discard.getByRole('button', { name: 'Keep editing' }).click();
	await expect(page).toHaveURL(/\/orders\/new$/);
	await page.getByRole('link', { name: 'Cancel' }).click();
	await page
		.getByRole('dialog', { name: 'Discard this order?' })
		.getByRole('button', { name: 'Discard' })
		.click();
	await expect(page).toHaveURL(/\/orders$/);
});

test('the menu shows the current page and the open-orders count', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders');

	// Wide: the sidebar says "Orders, N open" and the current page stands out.
	await page.setViewportSize({ width: 1200, height: 800 });
	const side = page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: /Orders, \d+ open/ });
	await expect(side).toBeVisible();
	await expect(side).toHaveClass(/on/);

	// Narrow: the tab bar shows the count beside the label, never over it.
	await page.setViewportSize({ width: 400, height: 800 });
	const tab = page
		.getByRole('navigation', { name: 'Tabs' })
		.getByRole('link', { name: /Orders, \d+ open/ });
	const count = tab.locator('.count');
	await expect(count).toBeVisible();
	await expect(count).toHaveText(/^\d+\+?$/);
	const countBox = (await count.boundingBox())!;
	const labelBox = await tab.evaluate((a) => {
		const text = [...a.childNodes].find((n) => n.nodeType === 3 && n.textContent?.trim());
		const r = document.createRange();
		r.selectNodeContents(text!);
		const b = r.getBoundingClientRect();
		return { x: b.x, y: b.y, width: b.width, height: b.height };
	});
	expect(labelBox.width).toBeGreaterThan(0);
	expect(countBox.x).toBeGreaterThanOrEqual(labelBox.x + labelBox.width - 0.5);
});

test('order rows keep pickup and amount on the second line', async ({ page }) => {
	await signIn(page);
	for (const width of [400, 1200]) {
		await page.setViewportSize({ width, height: 800 });
		await page.goto('/orders?show=all');
		const rows = page.locator('ul.list li a');
		const n = await rows.count();
		expect(n).toBeGreaterThan(0);
		for (let i = 0; i < n; i++) {
			const row = rows.nth(i);
			const pill = (await row.locator('.status').boundingBox())!;
			const due = (await row.locator('.l2 .dim').boundingBox())!;
			expect(due.y).toBeGreaterThan(pill.y + pill.height);
		}
	}
});

test('an order with no items saves with a warning', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders/new');
	await steps(page);
	await page.getByLabel('Customer name').fill('Or Empty');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(tomorrow());
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	await expect(page.getByText('This order has no items yet')).toBeVisible();
});

test('Make for an order from its page; it moves to Ready on its own', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders');
	await page.getByRole('link', { name: /#\d+ Jane Order/ }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^#\d+ Jane Order$/);
	const orderUrl = page.url();
	const title = (await page.getByRole('heading', { level: 1 }).textContent())!.trim();

	// A jar of icing, made from the Mk icing recipe (1 a batch): one batch to make.
	await page.getByRole('region', { name: 'Items' }).getByRole('link', { name: 'Edit' }).click();
	await steps(page);
	await page.getByRole('button', { name: /^\+ Custom item/ }).click();
	const custom = page.getByRole('dialog', { name: 'Custom item' });
	await custom.getByLabel('What is it').fill('Icing jar');
	await custom.getByLabel('Price each').fill('6.00');
	await custom.getByLabel('Made from a recipe? (optional)').selectOption({ label: 'Mk icing' });
	await custom.getByRole('button', { name: 'Add', exact: true }).click();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page).toHaveURL(orderUrl);

	await page.goto(`${orderUrl}?tab=kitchen`);
	const batches = page.getByRole('region', { name: 'Batches' });
	await expect(batches).toContainText('Mk icing');
	await expect(batches.locator('.status')).toHaveText('0 of 1 made');
	await expect(page.getByRole('region', { name: 'Made for this order' })).toContainText(
		'Nothing made for it yet'
	);

	// Make opens the recipe for this order at its batches.
	await batches.getByRole('link', { name: 'Make Mk icing' }).click();
	await expect(page).toHaveURL(/\/session\?from=scratch&batches=1&order=/);
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await expect(page.getByText(`For order ${title}`)).toBeVisible();
	await expect(page.getByRole('link', { name: title })).toHaveAttribute(
		'href',
		`${new URL(orderUrl).pathname}?tab=kitchen`
	);
	await page.getByRole('button', { name: 'Finish - store Mk icing' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
	// Saving comes back to the order's Kitchen tab, with what was stored.
	await expect(page).toHaveURL(`${orderUrl}?tab=kitchen`);
	await expect(page.getByRole('status').locator('.message')).toHaveText(/^Stored .*Mk icing$/);

	// Back on the order: the batch is covered, so it is Ready, and the session is listed.
	await expect(page.locator('.order-head .status')).toHaveText('Ready');
	await expect(batches.locator('.status')).toHaveText('Made');
	const made = page.getByRole('region', { name: 'Made for this order' });
	await expect(made).toContainText(/Mk icing × 1 · Finished/);
	await expect(made.getByRole('link', { name: 'Package' })).toHaveAttribute('href', '/package');
	await made.getByRole('link', { name: 'Open' }).click();
	await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
});

test('payments: a deposit lowers the balance', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders');
	await page.getByRole('link', { name: /#\d+ Jane Order/ }).click();
	await page.getByRole('link', { name: 'Payments' }).click();
	await expect(page).toHaveURL(/\?tab=payments$/);
	const list = page.getByRole('region', { name: 'Payments' });
	await expect(page.locator('.kitchen[data-hydrated="true"]')).toBeAttached();
	await expect(list).toContainText('Nothing paid yet');
	const total = (await list.locator('.ln').first().locator('b').textContent())!.trim();
	const cents = Math.round(Number(total.replace(/[$,]/g, '')) * 100);

	const form = page.locator('form[action="?tab=payments&/pay"]');
	// Nothing is paid, so it starts on Deposit with the whole balance.
	await expect(form.getByRole('button', { name: 'Deposit' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(form.getByLabel('Amount')).toHaveValue((cents / 100).toFixed(2));
	await form.getByLabel('Amount').fill('10.00');
	await expect(form.getByRole('button', { name: 'Record $10.00' })).toBeVisible();
	await form
		.getByRole('group', { name: 'How they paid' })
		.getByRole('button', { name: 'Cash' })
		.click();
	await form.getByRole('button', { name: 'Record $10.00' }).click();

	await expect(list).toContainText('Deposit · Cash');
	await expect(list.locator('.ln', { hasText: 'Paid so far' })).toContainText('$10.00');
	const left = '$' + ((cents - 1000) / 100).toFixed(2);
	await expect(list.locator('.ln', { hasText: 'Balance due' })).toContainText(left);
	await expect(page.locator('.order-head .bal')).toHaveText(left + ' due');
	// Afterwards the form is on Payment.
	await expect(form.getByRole('button', { name: 'Payment' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
});

test('cancelling a paid order records a refund', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders/new');
	await steps(page);
	await page.getByLabel('Customer name').fill('Or Throwaway');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(tomorrow());
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	const orderUrl = page.url();

	await page.goto(orderUrl + '?tab=payments');
	await expect(page.locator('.kitchen[data-hydrated="true"]')).toBeAttached();
	const form = page.locator('form[action="?tab=payments&/pay"]');
	await form.getByLabel('Amount').fill('5.00');
	await form.getByRole('button', { name: 'Record $5.00' }).click();
	const list = page.getByRole('region', { name: 'Payments' });
	await expect(list.locator('.ln', { hasText: 'Paid so far' })).toContainText('$5.00');

	await page.goto(orderUrl);
	await page.getByRole('button', { name: 'Cancel order' }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByRole('heading', { name: /^Cancel #\d+ Or Throwaway\?$/ })).toBeVisible();
	await expect(sheet).toContainText('$5.00 has been paid. Record a refund?');
	await sheet.getByRole('button', { name: 'Cancel and refund' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Cancelled');
	// Reopening by a status chip does not bring the cancel sheet back.
	await page.getByRole('button', { name: 'Confirmed' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Confirmed');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Cancelled');

	await page.goto(orderUrl + '?tab=payments');
	await expect(list).toContainText('Refund · Cash');
	await expect(list).toContainText('-$5.00');
	await expect(list.locator('.ln', { hasText: 'Paid so far' })).toContainText('$0.00');
});

test('picking up with short stock warns, takes the stock, and can be moved back', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/orders/new');
	await steps(page);
	await page.getByLabel('Customer name').fill('Or Pickup');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	// Six boxes with five in stock.
	for (let i = 0; i < 6; i++) await tile(page, 'Or cookie box').click();
	await expect(tile(page, 'Or cookie box').locator('.ct')).toHaveText('6');
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(tomorrow());
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	const orderUrl = page.url();
	const due = (await page.locator('.order-head .bal').textContent())!.trim().replace(/ due$/, '');

	await page.getByRole('button', { name: 'Picked up' }).click();
	const sheet = page.getByRole('dialog');
	await expect(
		sheet.getByRole('heading', { name: /^Mark #\d+ Or Pickup picked up\?$/ })
	).toBeVisible();
	await expect(sheet).toContainText(
		'Only 5 Or cookie box in stock; this takes 6 (stock goes to -1). Package them first, or pick up anyway.'
	);
	await expect(sheet.locator('.ln', { hasText: 'Balance due' })).toContainText(due);
	await expect(sheet.getByRole('link', { name: `Take ${due} first` })).toHaveAttribute(
		'href',
		`${new URL(orderUrl).pathname}?tab=payments`
	);
	await expect(sheet).toContainText(
		'This takes the items out of stock. You can move it back later.'
	);
	await sheet.getByRole('button', { name: 'Back' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await page.getByRole('button', { name: 'Picked up' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Picked up' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Picked up');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(
		page.getByRole('region', { name: 'Items' }).getByRole('link', { name: 'Edit' })
	).toHaveCount(0);

	// Moving it back by a status chip asks first; Keep leaves it picked up.
	await page.getByRole('button', { name: 'Ready' }).click();
	const back = page.getByRole('dialog');
	await expect(back.getByRole('heading', { name: /^Move #\d+ Or Pickup back\?$/ })).toBeVisible();
	await expect(back).toContainText('Its items go back in stock and its cost is cleared.');
	await back.getByRole('button', { name: 'Keep it picked up' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.locator('.order-head .status')).toHaveText('Picked up');
	// Move back puts the boxes back in stock.
	await page.getByRole('button', { name: 'Ready' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Move back' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Ready');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('button', { name: 'Picked up' }).click();
	await expect(page.getByRole('dialog')).toContainText('Only 5 Or cookie box in stock');
	await page.getByRole('dialog').getByRole('button', { name: 'Back' }).click();

	// Leave it cancelled so the open orders stay as the later specs expect.
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Cancelled');
});

/** Saves a new order for `name` with `count` taps of a product tile; returns its URL. */
async function orderOf(page: Page, name: string, product: string, count: number) {
	await page.goto('/orders/new');
	await steps(page);
	await page.getByLabel('Customer name').fill(name);
	await page.getByRole('button', { name: 'Next: Items' }).click();
	for (let i = 0; i < count; i++) await tile(page, product).click();
	await expect(tile(page, product).locator('.ct')).toHaveText(String(count));
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(tomorrow());
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	await expect(page.locator('.overview[data-hydrated="true"]')).toBeAttached();
	return page.url();
}

test('set aside part of a line, then all of it', async ({ page }) => {
	await signIn(page);
	// Four boxes with five in stock.
	await orderOf(page, 'Or Aside', 'Or cookie box', 4);
	const head = page.locator('.order-head');
	const row = page.getByRole('region', { name: 'Items' }).locator('.item', {
		hasText: '4 × Or cookie box'
	});
	await expect(row).toContainText('In stock: 5');
	const more = row.getByRole('button', { name: /Set aside one more/ });
	for (const n of [1, 2, 3]) {
		await more.click();
		await expect(row).toContainText(`${n} of 4`);
	}
	await expect(head.locator('.status')).toHaveText('Prepping');

	// The checkbox sets aside the whole line: nothing is left to make, so it is Ready.
	await row.getByRole('checkbox', { name: /Set aside/ }).check();
	await expect(head.locator('.status')).toHaveText('Ready');
	await expect(row.getByRole('checkbox', { name: /Set aside/ })).toBeChecked();
	await expect(row).not.toContainText('of 4');
	await page.getByRole('link', { name: 'Kitchen' }).click();
	await expect(page.getByRole('region', { name: 'Batches' })).toContainText(
		'Everything is set aside.'
	);
	await page.getByRole('link', { name: 'Overview' }).click();
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(head.locator('.status')).toHaveText('Cancelled');

	// More than the free stock can be set aside; the row warns. A product not for sale keeps the
	// selling grids unchanged.
	await page.goto('/products/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Or brownie box');
	await page.getByLabel('Price').fill('10.00');
	await page.getByText('More: taxable, for sale, colour, sort order').click();
	await page.getByLabel('For sale').uncheck();
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	await page.goto(page.url().split('?')[0] + '?tab=stock');
	await addStockByHand(page, '1', '3.00');
	await expectStock(page, 1, 0);
	await orderOf(page, 'Or Aside', 'Or brownie box', 2);
	const brownies = page.getByRole('region', { name: 'Items' }).locator('.item', {
		hasText: '2 × Or brownie box'
	});
	await expect(brownies).toContainText('In stock: 1');
	await brownies.getByRole('button', { name: /Set aside one more/ }).click();
	await expect(brownies).toContainText('1 of 2');
	await expect(brownies).not.toContainText('free in stock');
	await brownies.getByRole('button', { name: /Set aside one more/ }).click();
	await expect(brownies).toContainText('Only 1 free in stock');
	await expect(brownies.getByRole('checkbox', { name: /Set aside/ })).toBeChecked();

	// Leave it cancelled so the open orders stay as the later specs expect.
	await page.getByRole('button', { name: 'Cancel order' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
	await expect(head.locator('.status')).toHaveText('Cancelled');
});

/** A YYYY-MM-DD date as the calendar's day heading, "Sat, Dec 13". */
const dayLabel = (ymd: string) =>
	new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	}).format(new Date(`${ymd}T12:00:00Z`));

function daysAgo(n: number): string {
	const d = new Date(Date.now() - n * 24 * 60 * 60 * 1000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('Record keeps the back link, and its form is not inside a span', async ({ page }) => {
	await signIn(page);
	// Over a month back, like Or Booth Fair, so this month's expense totals are unchanged.
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Or NoJS Fair');
	await page.getByLabel('Date').fill(daysAgo(41));
	await page.getByLabel('Booth fee').fill('5');
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const path = new URL(page.url()).pathname;
	const back = encodeURIComponent('/calendar?show=events');
	await page.goto(`${path}?back=${back}`);
	await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
	const record = page.getByRole('button', { name: 'Record booth fee' });
	await expect(record).toBeVisible();
	await expect(page.locator('span form')).toHaveCount(0);
	await record.click();
	await expect(page.getByRole('link', { name: 'Booth fee recorded' }).first()).toBeVisible();
	expect(new URL(page.url()).searchParams.get('back')).toBe('/calendar?show=events');
	await expect(page.getByRole('link', { name: '← Calendar' })).toHaveAttribute(
		'href',
		'/calendar?show=events'
	);
	await page.getByLabel('More actions').click();
	await page.getByRole('button', { name: 'Archive event' }).click();
	await expect(page).toHaveURL(/\/calendar$/);
});

test('the When step picks the due date from a month with busy days shaded', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders/new');
	await steps(page);
	await page.getByLabel('Customer name').fill('Or Picker');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: 'Next: When' }).click();

	const due = tomorrow();
	const picker = page.getByRole('group', { name: /^Pick a day/ });
	// Prev and Next change the month in place.
	const title = picker.locator('xpath=..').locator('.head b');
	const shown = (await title.textContent())!.trim();
	await page.getByRole('button', { name: 'Next month' }).click();
	await expect(title).not.toHaveText(shown);
	await page.getByRole('button', { name: 'Previous month' }).click();
	await expect(title).toHaveText(shown);
	const month = new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		month: 'long',
		year: 'numeric'
	}).format(new Date(`${due}T12:00:00Z`));
	if (shown !== month) await page.getByRole('button', { name: 'Next month' }).click();

	// Jane Order is due tomorrow, so that day is shaded and says so.
	const day = picker.locator(`[data-date="${due}"]`);
	await expect(day).toHaveClass(/busy/);
	await expect(day).toHaveAttribute('aria-label', /#\d+ Jane Order/);
	await day.click();
	await expect(day).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByLabel('Or type the due date')).toHaveValue(due);
	await expect(page.getByText(/also due that day: .*Jane Order/)).toBeVisible();

	// The keyboard moves between days; Enter picks one.
	await day.focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Enter');
	const next = new Date(Date.parse(`${due}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
	await expect(page.getByLabel('Or type the due date')).toHaveValue(next);

	// Typing a date still works, and shows its month.
	await page.getByLabel('Or type the due date').fill('2030-03-15');
	await expect(title).toHaveText('March 2030');
	await expect(picker.locator('[data-date="2030-03-15"]')).toHaveAttribute('aria-pressed', 'true');

	await page.getByRole('link', { name: 'Cancel' }).click();
	await page
		.getByRole('dialog', { name: 'Discard this order?' })
		.getByRole('button', { name: 'Discard' })
		.click();
	await expect(page).toHaveURL(/\/orders$/);
});

test('the calendar lists orders by day, and its month grid opens a day in the list', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/orders');
	const balance = (await page
		.getByRole('link', { name: /#\d+ Jane Order/ })
		.locator('.bal')
		.textContent())!.trim();
	expect(balance).toMatch(/^\$[\d,.]+ due$/);

	// The nav's Calendar opens the list: Jane Order under its due day, with its balance.
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Calendar' })
		.click();
	await expect(page).toHaveURL(/\/calendar$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Calendar');
	const due = tomorrow();
	const dayGroup = page.getByRole('region', { name: new RegExp(`^${dayLabel(due)}`) });
	const row = dayGroup.getByRole('link', { name: /#\d+ Jane Order/ });
	await expect(row).toContainText('Order');
	await expect(row).toContainText(balance);
	await expect(row.locator('.status')).toHaveText('Ready');

	// Month: the order is a chip on its due day.
	await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'Month' }).click();
	await expect(page).toHaveURL(/\?view=month&month=\d{4}-\d{2}$/);
	// The header reads ‹ Month › Today … List|Month, as in the mockup.
	const xOf = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.x;
	const nextX = await xOf(page.getByRole('link', { name: 'Next month' }));
	const todayX = await xOf(page.getByRole('link', { name: 'Today', exact: true }));
	const switchX = await xOf(page.getByRole('navigation', { name: 'View' }));
	expect(todayX).toBeGreaterThan(nextX);
	expect(switchX).toBeGreaterThan(todayX);
	if (!(await page.locator(`a[data-date="${due}"]:not(.out)`).count()))
		await page.getByRole('link', { name: 'Next month' }).click();
	const cell = page.locator(`a[data-date="${due}"]:not(.out)`);
	await expect(cell.locator('.chip.order', { hasText: /#\d+ Jane Order/ })).toBeVisible();
	// Month is remembered on this device.
	await page.goto('/calendar');
	await expect(page.locator('.grid a[data-date]').first()).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Calendar');

	// Tapping the day opens the list at that day, highlighted.
	await page.goto(`/calendar?view=month&month=${due.slice(0, 7)}`);
	await page.locator(`a[data-date="${due}"]:not(.out)`).click();
	await expect(page).toHaveURL(new RegExp(`\\?view=list&day=${due}$`));
	const opened = page.locator(`section[data-day="${due}"]`);
	await expect(opened).toHaveAttribute('aria-current', 'date');
	await expect(opened).toHaveClass(/hl/);
	await expect(opened.getByRole('link', { name: /#\d+ Jane Order/ })).toBeInViewport();
	// List switches back, and is remembered.
	await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'List' }).click();
	await page.goto('/calendar');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Calendar');
});

test('Record booth fee makes one expense, and Add expense can be for an order', async ({
	page
}) => {
	await signIn(page);
	// Over a month back, so this month's expense totals the later specs check are unchanged.
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Or Booth Fair');
	await page.getByLabel('Date').fill(daysAgo(40));
	await page.getByLabel('Booth fee').fill('40');
	await page.getByRole('button', { name: 'Save event' }).click();
	// A new event opens on its Plan tab.
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	await page
		.getByRole('navigation', { name: 'Event' })
		.getByRole('link', { name: 'Overview' })
		.click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);

	const record = page.getByRole('button', { name: 'Record booth fee' });
	await expect(record).toHaveText('Record');
	await record.click();
	const recorded = page.getByRole('link', { name: 'Booth fee recorded' });
	await expect(recorded).toBeVisible();
	await expect(page.getByRole('button', { name: /^Record booth fee/ })).toHaveCount(0);
	await page.reload();
	await expect(recorded).toHaveCount(1);
	await expect(page.getByRole('button', { name: /^Record booth fee/ })).toHaveCount(0);
	await recorded.click();
	await expect(page).toHaveURL(/\/expenses\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Or Booth Fair');
	await expect(page.locator('.tile:has(.l:text-is("Total")) .v')).toHaveText('$40.00');
	await expect(page.locator('.tile:has(.l:text-is("For")) .v')).toContainText('Or Booth Fair');

	// Add expense's For list offers the open order.
	await page.goto('/expenses/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	const forList = page.getByRole('combobox', { name: /^For/ });
	await expect(forList.locator('option', { hasText: /#\d+ Jane Order/ })).toHaveCount(1);
	await expect(forList.locator('option', { hasText: 'Or Booth Fair' })).toHaveCount(0);
	await expect(forList).toHaveValue('');
});
