import { expect, test, type Page } from '@playwright/test';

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
	await page.getByLabel('Name').fill('Or cookie box');
	await page.getByLabel('Price').fill('12.00');
	await page.getByLabel('For sale').uncheck();
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	const form = page.locator('form[action="?/addStock"]');
	await form.getByLabel('Quantity').fill('5');
	await form.getByLabel('Cost each').fill('4.00');
	await form.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByText('Fresh 5 · Frozen 0')).toBeVisible();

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
	await expect(page.getByRole('status').locator('.message')).toHaveText(/^Stored .*Mk icing$/);

	// Back on the order: the batch is covered, so it is Ready, and the session is listed.
	await page.goto(`${orderUrl}?tab=kitchen`);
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
