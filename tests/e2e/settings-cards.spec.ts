import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}
const { version } = JSON.parse(
	readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')
) as { version: string };

const tax = (page: Page) => page.getByRole('region', { name: 'Sales tax', exact: true });
const cost = (page: Page) => page.getByRole('region', { name: 'Cost and margin', exact: true });

// Runs after foundation.spec.ts (alphabetical, one worker), which creates Owner. Saves unchanged values.
test('settings cards clear stale feedback when another card opens or a failed edit is cancelled', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/settings/money');
	await page.waitForLoadState('networkidle');
	const tax = page.getByRole('region', { name: 'Sales tax', exact: true });
	const cost = page.getByRole('region', { name: 'Cost and margin', exact: true });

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

	await cost.getByRole('link', { name: 'Cancel' }).click();
	await cost.getByRole('link', { name: 'Edit' }).click();
	await expect(cost.getByRole('alert')).toHaveCount(0);
	await expect(cost.getByLabel('Purchases averaged for cost')).toHaveValue(stored);
});

test('saving the tax card leaves an unsaved cost window as stored', async ({ page }) => {
	await signIn(page);
	await page.goto('/settings/money');
	await page.waitForLoadState('networkidle');
	const before = await cost(page).locator('.row').first().textContent();

	await cost(page).getByRole('link', { name: 'Edit' }).click();
	const field = cost(page).getByLabel('Purchases averaged for cost');
	const stored = await field.inputValue();
	await field.fill(stored === '7' ? '8' : '7');

	await tax(page).getByRole('link', { name: 'Edit' }).click();
	await tax(page).getByRole('button', { name: 'Save' }).click();
	await expect(tax(page).getByText('Saved.')).toBeVisible();

	await page.reload();
	await expect(cost(page).locator('.row').first()).toHaveText(before!);
	await cost(page).getByRole('link', { name: 'Edit' }).click();
	await expect(cost(page).getByLabel('Purchases averaged for cost')).toHaveValue(stored);
});

test('tax Off hides the rate; switching back to Added shows the old rate', async ({ page }) => {
	await signIn(page);
	await page.goto('/settings/money');
	await page.waitForLoadState('networkidle');
	const t = tax(page);
	const save = async () => {
		await t.getByRole('button', { name: 'Save' }).click();
		await expect(t.getByText('Saved.')).toBeVisible();
	};

	await t.getByRole('link', { name: 'Edit' }).click();
	const mode = await t.locator('input[name="taxMode"]:checked').inputValue();
	const rate = await t.getByLabel('Default rate (%)').inputValue();
	try {
		await t.getByLabel('Added at checkout').check();
		await t.getByLabel('Default rate (%)').fill('6.5');
		await save();
		await expect(t.getByText('6.5%')).toBeVisible();

		await t.getByRole('link', { name: 'Edit' }).click();
		await t.getByLabel('Off', { exact: true }).check();
		await save();
		await expect(t.getByText('Default rate')).toHaveCount(0);
		await expect(t.getByText('6.5%')).toHaveCount(0);

		await t.getByRole('link', { name: 'Edit' }).click();
		await expect(t.getByLabel('Default rate (%)')).toHaveValue('6.5');
		await t.getByLabel('Added at checkout').check();
		await save();
		await expect(t.getByText('6.5%')).toBeVisible();
	} finally {
		// Put back what was stored, for the specs that follow.
		await page.goto('/settings/money?edit=tax');
		await t.locator(`input[name="taxMode"][value="${mode}"]`).check();
		await t.getByLabel('Default rate (%)').fill(rate);
		await t.getByRole('button', { name: 'Save' }).click();
		await expect(t.getByText('Saved.')).toBeVisible();
	}
});

test('cards save and cancel without JavaScript', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await signIn(page);

	await page.goto('/settings/money?edit=tax');
	await tax(page).getByRole('button', { name: 'Save' }).click();
	await expect(tax(page).getByText('Saved.')).toBeVisible();

	await page.goto('/settings/money?edit=cost');
	await expect(cost(page).locator('form')).toHaveCount(1);
	await cost(page).getByRole('link', { name: 'Cancel' }).click();
	await expect(page).toHaveURL(/\/settings\/money$/);
	await expect(cost(page).locator('form')).toHaveCount(0);
	await expect(cost(page).getByRole('link', { name: 'Edit' })).toBeVisible();
	await context.close();
});

test('Settings shows the version and a Source code link that opens in a new tab', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/settings');
	const about = page.getByRole('region', { name: 'About' });
	const link = about.getByRole('link', { name: /Source code/ });
	await expect(link).toContainText(`Version ${version}`);
	await expect(link).toHaveAttribute('href', 'https://github.com/itskestrel/cottage-core-business');
	await expect(link).toHaveAttribute('target', '_blank');
	await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});
