import { expect, type Page } from '@playwright/test';

/**
 * Gives a today's event its starting cash from the event's page, so the selling screen doesn't
 * ask for it. For specs about other parts of selling.
 */
export async function startTill(page: Page, eventPath: string, amount = '0') {
	await page.goto(eventPath);
	const card = page.getByRole('region', { name: 'Till', exact: true });
	await card.getByLabel('Started with').fill(amount);
	await card.getByRole('button', { name: 'Save till' }).click();
	await expect(card.getByRole('status')).toHaveText('Till saved');
}

/** Skips the selling screen's starting-cash question, which shows with an event chosen. */
export async function skipTill(page: Page) {
	await page
		.getByRole('dialog', { name: 'Starting cash in the till?' })
		.getByRole('button', { name: 'Skip' })
		.click();
}
