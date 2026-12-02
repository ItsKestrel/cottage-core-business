import { expect, test } from '@playwright/test';

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner. Saves unchanged values.
test('settings cards clear stale feedback when another card opens or a failed edit is cancelled', async ({
	page
}) => {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	await page.goto('/settings/money');
	await page.waitForLoadState('networkidle');
	const tax = page.getByRole('region', { name: 'Sales tax' });
	const cost = page.getByRole('region', { name: 'Cost and margin' });

	await tax.getByRole('link', { name: 'Edit' }).click();
	await tax.getByRole('button', { name: 'Save' }).click();
	await expect(tax.getByText('Saved.')).toBeVisible();

	await cost.getByRole('link', { name: 'Edit' }).click();
	await expect(tax.getByText('Saved.')).toHaveCount(0);

	const stored = await cost.getByLabel('Purchases averaged for cost').inputValue();
	await cost.getByLabel('Purchases averaged for cost').fill('11');
	// Skip the browser's own max=10 check so the server's message is what shows.
	await cost.locator('form').evaluate((f) => ((f as HTMLFormElement).noValidate = true));
	await cost.getByRole('button', { name: 'Save' }).click();
	await expect(cost.getByRole('alert')).toBeVisible();

	await cost.getByRole('button', { name: 'Cancel' }).click();
	await cost.getByRole('link', { name: 'Edit' }).click();
	await expect(cost.getByRole('alert')).toHaveCount(0);
	await expect(cost.getByLabel('Purchases averaged for cost')).toHaveValue(stored);
});
