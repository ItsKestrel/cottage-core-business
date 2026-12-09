import { expect, test, type Page } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner. Its own "Sp"
// item, event and order keep it apart from the other specs.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

function ymd(offsetDays: number): string {
	const d = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function pickItem(scope: ReturnType<Page['getByRole']>, name: string) {
	const item = scope.getByRole('combobox', { name: 'Item', exact: true });
	await item.fill(name);
	await item.press('Tab');
	await expect(item).toHaveValue(name);
}

let itemUrl = '';

test('supplies: taken to an event, a quarter comes back', async ({ page }) => {
	await signIn(page);

	// 100 napkins at 2¢.
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill('Sp napkins');
	await page.getByLabel('Measured by').selectOption('count');
	await page.locator('select[name="displayUnit"]').selectOption('each');
	await page.getByLabel(/^On hand now/).fill('100');
	await page.getByLabel(/^Cost per/).fill('0.02');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Sp napkins' })).toBeVisible();
	itemUrl = page.url();

	// An event whose day has passed, so a supply added now is taken at once. Over a month back,
	// so the Sell screen doesn't pick it and the later specs' figures are unchanged.
	await page.goto('/events/new');
	await expect(page.locator('form[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Name').fill('Sp Market');
	await page.getByLabel('Date').fill(ymd(-40));
	await page.getByRole('button', { name: 'Save event' }).click();
	await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\?tab=plan$/);
	const eventUrl = page.url().replace(/\?.*$/, '');

	const supplies = page.getByRole('region', { name: 'Supplies' });
	await expect(supplies).toContainText("anything you bring that isn't sold");
	await supplies.getByRole('button', { name: '+ Add supply' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add supply' });
	await pickItem(sheet, 'Sp napkins');
	await sheet.getByLabel('Containers').fill('2');
	await sheet.getByLabel('Each holds').fill('40');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(supplies).toContainText('Sp napkins · 2 × 40 each');
	await expect(supplies).toContainText('Taken');
	await expect(supplies).toContainText('Came back not recorded');

	// A quarter of one container came back, none of the other: 70 used.
	await supplies
		.getByRole('radiogroup', { name: 'Sp napkins, container 1, came back' })
		.getByRole('radio', { name: '¼' })
		.check();
	await supplies
		.getByRole('radiogroup', { name: 'Sp napkins, container 2, came back' })
		.getByRole('radio', { name: 'None' })
		.check();
	await expect(supplies).toContainText('Used 70 each');

	// Removing a taken line asks first; Keep it leaves it as it was.
	await supplies.getByRole('button', { name: 'Remove Sp napkins' }).click();
	const confirm = page.getByRole('dialog', { name: 'Remove Sp napkins?' });
	await expect(confirm).toContainText(
		'What was taken goes back into stock, and what came back is cleared.'
	);
	await confirm.getByRole('button', { name: 'Keep it' }).click();
	await expect(confirm).toHaveCount(0);
	await expect(supplies).toContainText('Used 70 each');

	await page.goto(itemUrl);
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('30');

	await page.goto(eventUrl);
	await expect(page.getByText('Supplies used')).toBeVisible();
	await expect(page.locator('.ln', { hasText: 'Supplies used' })).toContainText('$1.40');
});

test('order extras: taken out at pickup', async ({ page }) => {
	await signIn(page);
	await page.goto('/orders/new');
	await expect(page.locator('.order-steps[data-hydrated="true"]')).toBeAttached();
	await page.getByLabel('Customer name').fill('Sp Extras');
	await page.getByRole('button', { name: 'Next: Items' }).click();
	await page.getByRole('button', { name: /^\+ Custom item/ }).click();
	const custom = page.getByRole('dialog', { name: 'Custom item' });
	await custom.getByLabel('What is it').fill('Sp cheesecake');
	await custom.getByLabel('Price each').fill('30.00');
	await custom.getByRole('button', { name: 'Add', exact: true }).click();
	await page.getByRole('button', { name: 'Next: When' }).click();
	await page.getByLabel('Due date').fill(ymd(1));
	await page.getByRole('button', { name: 'Next: Review' }).click();
	await page.getByRole('button', { name: 'Save order', exact: true }).click();
	await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
	const orderUrl = page.url();

	await page.goto(`${orderUrl}?tab=kitchen`);
	const extras = page.getByRole('region', { name: /^Extras/ });
	await extras.getByRole('button', { name: '+ Add extra' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add extra' });
	await pickItem(sheet, 'Sp napkins');
	await sheet.getByLabel('Amount').fill('5');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(extras).toContainText('Sp napkins · 5 each');

	await page.goto(orderUrl);
	await page.getByRole('button', { name: 'Picked up' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Picked up' }).click();
	await expect(page.locator('.order-head .status')).toHaveText('Picked up');

	await page.goto(itemUrl);
	await expect(page.getByRole('group', { name: 'On hand' })).toContainText('25');
});
