import { expect, type Page } from '@playwright/test';

// Add expense's item rows: type into the add row (or click "+ Other line"), fill the row's
// sheet, then Done.

export const itemsSection = (page: Page) =>
	page.getByRole('region', { name: 'Items from this purchase' });
export const itemRows = (page: Page) => itemsSection(page).locator('tbody tr');
export const addRow = (page: Page) => page.getByRole('combobox', { name: 'Add an item' });
/** The open row sheet (the camera panel and receipt viewer have no Remove). */
export const lineSheet = (page: Page) =>
	page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Remove' }) });

/** Types into the add row and picks `option` (an item's name, or `New item "…"`). */
export async function pickInAddRow(page: Page, typed: string, option = typed) {
	await addRow(page).fill(typed);
	await page.getByRole('option', { name: option, exact: true }).click();
	await expect(lineSheet(page)).toBeVisible();
	return lineSheet(page);
}

export async function sheetDone(page: Page) {
	await lineSheet(page).getByRole('button', { name: 'Done' }).click();
	await expect(lineSheet(page)).toHaveCount(0);
}

/** Adds a new stock item with a new package size, then closes its sheet. */
export async function addNewItem(
	page: Page,
	name: string,
	o: { kind?: string; size: string; unit: string; count: string; price: string }
) {
	const sheet = await pickInAddRow(page, name, `New item "${name}"`);
	await expect(sheet.getByLabel('New item name')).toHaveValue(name);
	await sheet.getByLabel('Kind').selectOption({ label: o.kind ?? 'Ingredient' });
	await sheet.getByLabel('Size', { exact: true }).fill(o.size);
	await sheet.getByRole('combobox', { name: /^Unit/ }).selectOption(o.unit);
	await sheet.getByLabel('How many').fill(o.count);
	await sheet.getByLabel('Price each').fill(o.price);
	await sheetDone(page);
}

/** Adds an "other" line through "+ Other line", then closes its sheet. */
export async function addOther(
	page: Page,
	o: { description: string; category: string; amount: string }
) {
	await page.getByRole('button', { name: '+ Other line' }).click();
	const sheet = lineSheet(page);
	await sheet.getByLabel('Description').fill(o.description);
	await sheet.getByLabel('Category').selectOption({ label: o.category });
	await sheet.getByLabel('Amount').fill(o.amount);
	await sheetDone(page);
}
