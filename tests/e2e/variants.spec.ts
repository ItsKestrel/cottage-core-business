import { expect, test, type Page } from '@playwright/test';
import { editorReady } from './editor';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner. Its own "Vt"
// items and recipe keep it apart from the other specs.

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

async function addVariant(page: Page, name: string) {
	await page.getByRole('button', { name: '+ Add variant' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add variant' });
	await sheet.getByLabel('Name').fill(name);
	await sheet.getByLabel('Unit').selectOption('each');
	await sheet.getByLabel(/^One each gives/).fill('1');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(
		page.getByRole('region', { name: 'Variants' }).getByRole('listitem').filter({ hasText: name })
	).toContainText('1 each gives 1 each');
}

async function variantRow(page: Page, n: number, amount: string, name: string, from: string) {
	if (n > 1) await page.getByRole('button', { name: 'Add ingredient', exact: true }).click();
	const row = page.getByRole('group', { name: `Ingredient ${n}`, exact: true });
	await row.getByLabel('Amount').fill(amount);
	const item = row.getByRole('combobox', { name: 'Item', exact: true });
	await item.fill(name);
	await item.press('Tab');
	await expect(item).toHaveValue(`${name} · from ${from}`);
	await row.getByRole('combobox', { name: 'Unit' }).selectOption('each');
}

test('variants: yolks and whites from eggs', async ({ page }) => {
	await signIn(page);

	// An egg, with 12 on hand at 30¢.
	await page.goto('/inventory/new');
	await page.getByLabel('Name').fill('Vt egg');
	await page.getByLabel('Measured by').selectOption('count');
	await page.locator('select[name="displayUnit"]').selectOption('each');
	await page.getByLabel(/^On hand now/).fill('12');
	await page.getByLabel(/^Cost per/).fill('0.30');
	await page.getByRole('button', { name: 'Add item' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Vt egg' })).toBeVisible();
	const eggUrl = page.url();

	await addVariant(page, 'Vt egg yolk');
	await addVariant(page, 'Vt egg white');

	// Meringues use 3 yolks and 6 whites: the batch costs 6 eggs.
	await page.goto('/recipes/new');
	await editorReady(page);
	await page.getByLabel('Name', { exact: true }).fill('Vt meringues');
	await page.getByLabel('Makes how many (yield)').fill('12');
	await variantRow(page, 1, '3', 'Vt egg yolk', 'Vt egg');
	await variantRow(page, 2, '6', 'Vt egg white', 'Vt egg');
	await page.getByRole('button', { name: 'Save recipe' }).click();
	await expect(page).toHaveURL(/\/recipes\/[0-9a-f-]{36}$/);
	await expect(page.getByText('$1.80').first()).toBeVisible();

	// Making a batch takes the 6 eggs once.
	await page.goto('/make');
	await page.getByRole('link', { name: 'Vt meringues', exact: true }).click();
	await expect(page.locator('.start[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Start from scratch' }).click();
	const sheet = page.getByRole('dialog');
	await sheet.getByLabel('Batches').fill('1');
	await sheet.getByRole('button', { name: 'Continue' }).click();
	await expect(page.locator('.making[data-hydrated="true"]')).toBeAttached();
	await page.getByRole('button', { name: 'Finish - store Vt meringues' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('status').locator('.message')).toContainText('Stored 12');

	await page.goto(eggUrl);
	await expect(page.getByRole('region', { name: 'Summary' })).toContainText('6 each');

	// The make's history shows what each line took of the eggs.
	await page.goto('/sessions');
	await page.getByRole('link', { name: 'Vt meringues', exact: true }).click();
	await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}$/);
	await expect(page.getByText('took 3 Vt egg')).toHaveCount(2);
});
