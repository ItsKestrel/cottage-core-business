import { expect, test, type Page } from '@playwright/test';

// Runs last in the chromium project (alphabetical, one worker): the restore signs everyone out.
// foundation.spec.ts made Owner and helper1; the built server's scheduler catches up on its own.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username = 'Owner', password = 'correct horse') {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

async function openBackup(page: Page) {
	await page.goto('/settings/backup');
	await expect(page.locator('[data-hydrated="true"]')).toBeAttached();
}

const rows = (page: Page) => page.locator('table.saved tbody tr');

test('the scheduler makes a Daily backup in the built app', async ({ page }) => {
	test.setTimeout(120_000);
	await signIn(page);
	await expect(async () => {
		await openBackup(page);
		await expect(rows(page).filter({ hasText: 'Daily' }).first()).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 90_000, intervals: [5000] });
});

test('back up now adds a Manual row', async ({ page }) => {
	await signIn(page);
	await openBackup(page);
	const before = await rows(page).filter({ hasText: 'Manual' }).count();
	await page.getByRole('button', { name: 'Back up now' }).click();
	await expect(page.getByText('Backup saved.')).toBeVisible();
	await expect(page.getByTestId('last-backup')).toContainText('✓');
	await expect(rows(page).filter({ hasText: 'Manual' })).toHaveCount(before + 1);
});

test('download gives a zip', async ({ page }) => {
	await signIn(page);
	await openBackup(page);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		rows(page).first().getByRole('link', { name: 'Download' }).click()
	]);
	expect(download.suggestedFilename()).toMatch(
		/^cottage-backup-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}-\d{4}-(manual|daily)(-\d+)?\.zip$/
	);
	const [now] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect(now.suggestedFilename()).toMatch(
		/^cottage-backup-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}-\d{4}-manual(-\d+)?\.zip$/
	);
});

test('restore from a file is folded away and still uploads', async ({ page }) => {
	await signIn(page);
	await openBackup(page);
	const fold = page.locator('details', { hasText: 'Restore from a file' });
	await expect(fold).not.toHaveAttribute('open', /.*/);
	await expect(page.getByLabel('Backup zip file')).toBeHidden();
	await expect(page.locator('details', { hasText: 'Where backups are kept' })).not.toHaveAttribute(
		'open',
		/.*/
	);
	await expect(page.getByText('Daily at 3:00 AM')).toBeVisible();
	await expect(page.getByText('Last 14 kept')).toBeVisible();

	const [download] = await Promise.all([
		page.waitForEvent('download'),
		rows(page).first().getByRole('link', { name: 'Download' }).click()
	]);
	await fold.getByText('Restore from a file').click();
	await page.getByLabel('Backup zip file').setInputFiles(await download.path());
	await fold.getByRole('button', { name: 'Restore…' }).click();
	await expect(page.getByLabel('Type RESTORE to confirm')).toBeVisible();
});

test('restore needs RESTORE and signs out', async ({ page }) => {
	test.setTimeout(120_000);
	await signIn(page);
	await openBackup(page);
	expect(await rows(page).count()).toBeGreaterThan(1);

	await rows(page).nth(1).getByRole('button', { name: 'Restore…' }).click();
	const restore = page.getByRole('button', { name: 'Restore', exact: true });
	const field = page.getByLabel('Type RESTORE to confirm');
	await expect(field).toBeVisible();
	await expect(restore).toBeDisabled();
	await expect(page.getByText('Restoring… this can take a minute.')).toHaveCount(0);

	await field.fill('restore');
	await expect(restore).toBeDisabled();
	await field.fill('RESTORE');
	await expect(restore).toBeEnabled();

	// confirming a different backup starts with an empty field
	await rows(page).nth(0).getByRole('button', { name: 'Restore…' }).click();
	await expect(field).toHaveValue('');
	await expect(restore).toBeDisabled();

	await field.fill('RESTORE');
	// hold the restore POST so the in-progress message can be seen
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(
		(url) => url.search.includes('/restore'),
		async (route) => {
			if (route.request().method() !== 'POST') return route.continue();
			await held;
			await route.continue();
		}
	);
	await restore.click();
	await expect(page.getByText('Restoring… this can take a minute.')).toBeVisible();
	release();
	await expect(page).toHaveURL(/\/login/, { timeout: 90_000 });
	await expect(page.getByText(/Restored the backup from/)).toBeVisible();

	await signIn(page);
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page).not.toHaveURL(/\/login/);
});

test('helper cannot open Settings → Backup', async ({ page }) => {
	await signIn(page, 'helper1', 'helper pass');
	const res = await page.goto('/settings/backup');
	expect(res?.status()).toBe(403);
});
