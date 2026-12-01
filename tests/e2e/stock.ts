import { expect, type Page } from '@playwright/test';

// The product page's Stock tab: tiles show the counts, and each tool opens as a sheet.

/** Opens Add by hand on the Stock tab, enters a quantity and cost, and saves. */
export async function addStockByHand(page: Page, qty: number | string, cost: string) {
	await page.getByRole('button', { name: 'Add by hand' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add stock by hand' });
	await sheet.getByLabel('Quantity').fill(String(qty));
	await sheet.getByLabel('Cost each').fill(cost);
	await sheet.getByRole('button', { name: 'Add stock' }).click();
	await expect(page.getByText('Stock added.')).toBeVisible();
}

/** Expects the Fresh and Frozen tiles on the Stock tab to show these counts. */
export async function expectStock(page: Page, fresh: number | string, frozen: number | string) {
	const value = (label: string) =>
		page
			.locator('.tile')
			.filter({ has: page.getByText(label, { exact: true }) })
			.locator('.v');
	await expect(value('Fresh')).toHaveText(String(fresh));
	await expect(value('Frozen')).toHaveText(String(frozen));
}
