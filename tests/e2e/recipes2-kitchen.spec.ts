import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, username: string, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/**
 * Slows the form post to `glob`, clicks the button, and notes (in sessionStorage, which survives
 * the navigation) whether the button was disabled while the post was in flight.
 */
async function postSlowly(page: Page, glob: string, name: string) {
	await page.route(glob, async (route) => {
		if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 400));
		await route.continue();
	});
	await page.evaluate((label) => {
		sessionStorage.removeItem('disabledWhilePosting');
		document.addEventListener(
			'submit',
			() =>
				setTimeout(() => {
					const button = [...document.querySelectorAll('button')].find(
						(b) => b.textContent?.trim() === label
					);
					sessionStorage.setItem('disabledWhilePosting', String(!!button?.disabled));
				}, 100),
			true
		);
	}, name);
	await page.getByRole('button', { name }).click();
}

async function wasDisabled(page: Page, glob: string) {
	await page.unroute(glob);
	return page.evaluate(() => sessionStorage.getItem('disabledWhilePosting') === 'true');
}

test('prep two batches of cookies and see them waiting', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.getByRole('link', { name: 'Prep', exact: true }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Prep' })).toBeVisible();
	await page.getByRole('link', { name: 'New prep' }).click();
	await expect(page).toHaveURL(/\/prep\/new$/);
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');

	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	await page.getByLabel('Batches', { exact: true }).fill('2');
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	const sheet = page.getByRole('region', { name: 'Prep sheet' });
	await expect(sheet.getByRole('heading', { name: '1: Dry mix' })).toHaveCount(2);
	await expect(sheet.getByText('500 g Flour, all-purpose')).toHaveCount(2);

	// Typing slowly keeps every digit and the focus, and the sheet follows.
	const batches = page.getByLabel('Batches', { exact: true });
	await batches.fill('');
	await batches.pressSequentially('12', { delay: 700 });
	await expect(batches).toHaveValue('12');
	await expect(batches).toBeFocused();
	await expect(page.getByRole('heading', { name: 'Batch 12' })).toBeVisible();
	await expect(batches).toBeFocused();
	await batches.fill('2');
	await expect(page.getByRole('heading', { name: 'Batch 12' })).toHaveCount(0);

	await page.getByLabel('Combine batches into one set').check();
	await expect(page.getByRole('heading', { name: 'All 2 batches' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toHaveCount(0);
	// The URL keeps the form, so a reload keeps it too.
	await page.reload();
	await expect(page.getByLabel('Batches', { exact: true })).toHaveValue('2');
	await expect(page.getByLabel('Combine batches into one set')).toBeChecked();

	await page.getByLabel('Combine batches into one set').uncheck();
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark prepped' }).click();

	await expect(page.getByText('Prepped 2 kits')).toBeVisible();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(2);

	await page.goto('/');
	const box = page.getByRole('region', { name: 'Prepped and waiting' });
	await expect(box.getByText(/Chocolate chip cookies - 1 batch,/).first()).toBeVisible();
});

test('a leftover kit can be returned or tossed', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/prep/new');
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	await page.getByRole('button', { name: 'Mark prepped' }).click();
	await expect(page.getByText('Prepped 1 kit', { exact: true })).toBeVisible();
	await expect(page.locator('ul.kits li')).toHaveCount(3);

	await page.locator('ul.kits li a').first().click();
	await expect(page).toHaveURL(/\/prep\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('link', { name: 'Use in a batch' })).toBeVisible();
	await page.getByRole('button', { name: 'Void' }).click();
	await expect(page.getByRole('alert')).toContainText('Enter a reason');
	// One tap only asks; the second button returns.
	await page.getByRole('button', { name: 'Return to stock' }).click();
	await expect(page).toHaveURL(/\/prep\/[0-9a-f-]{36}$/);
	await page.getByRole('button', { name: 'Confirm return' }).click();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(2);

	await page.getByRole('link', { name: 'Done' }).click();
	await expect(page).toHaveURL(/\/prep\?done=1$/);
	await expect(page.locator('ul.kits li')).toHaveCount(1);
	await expect(page.locator('ul.kits li').first()).toContainText('Returned');
});

test('a mistaken toss is undone and the kit waits again', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/prep');
	const waiting = await page.locator('ul.kits li').count();
	await page.goto('/prep/new');
	await expect(page.locator('#prepform')).toHaveAttribute('data-hydrated', 'true');
	const mark = page.getByRole('button', { name: 'Mark prepped' });
	await expect(mark).toBeDisabled();
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await expect(page.getByRole('heading', { name: 'Batch 1' })).toBeVisible();
	// While the post is in flight the button is disabled, so a double tap prepares once.
	await postSlowly(page, '**/prep/new*', 'Mark prepped');
	await expect(page.getByText('Prepped 1 kit', { exact: true })).toBeVisible();
	expect(await wasDisabled(page, '**/prep/new*')).toBe(true);
	await expect(page.locator('ul.kits li')).toHaveCount(waiting + 1);

	const kitLink = page.locator('ul.kits li a').last();
	const kitPath = (await kitLink.getAttribute('href'))!;
	await kitLink.click();
	await expect(page).toHaveURL(new RegExp(`${kitPath}$`));
	await page.getByRole('button', { name: 'Toss', exact: true }).click();
	await page.getByRole('button', { name: 'Confirm toss' }).click();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(waiting);

	await page.goto(kitPath);
	await expect(page.getByText(/ - Tossed - /)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Toss', exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: 'Undo toss' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter a reason');
	await page.getByLabel('Reason').fill('Tapped the wrong button');
	await page.getByRole('button', { name: 'Undo toss' }).click();
	await expect(page.getByText(/ - Waiting - /)).toBeVisible();
	await expect(page).toHaveURL(new RegExp(`${kitPath}$`));
	await expect(page.getByRole('link', { name: 'Use in a batch' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Undo toss' })).toHaveCount(0);
	await page.goto('/prep');
	await expect(page.locator('ul.kits li')).toHaveCount(waiting + 1);

	// Waiting again, it can be voided like any waiting kit (and later tests expect the old count).
	await page.goto(kitPath);
	await page.getByLabel('Reason', { exact: true }).fill('Test kit');
	await page.getByRole('button', { name: 'Void', exact: true }).click();
	await expect(page).toHaveURL(/\/prep$/);
	await expect(page.locator('ul.kits li')).toHaveCount(waiting);
});

test('Enter before the page is live shows the sheet and prepares nothing', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/prep');
	const waiting = await page.locator('ul.kits li').count();
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/prep/new', { waitUntil: 'domcontentloaded' });
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	const batches = page.getByLabel('Batches', { exact: true });
	await batches.fill('2');
	await batches.press('Enter');
	await expect(page).toHaveURL(/\/prep\/new\?/);
	await expect(page).toHaveURL(/batches=2/);
	await expect(page.getByRole('heading', { name: 'Batch 2' })).toBeVisible();
	release();
	await page.waitForLoadState('networkidle');
	await page.unroute('**/_app/**/*.js');
	await page.goto('/prep');
	await expect(page.locator('ul.kits li')).toHaveCount(waiting);
});

/** Home's "Ready to sell" counts for the cookie, 0 when it isn't listed. */
async function cookieStock(page: Page) {
	await page.goto('/');
	const link = page
		.getByRole('region', { name: 'Ready to sell' })
		.getByRole('link', { name: /^Chocolate chip cookie - / });
	if ((await link.count()) === 0) return { fresh: 0, frozen: 0 };
	const text = (await link.textContent()) ?? '';
	return {
		fresh: Number(/(-?\d+) fresh/.exec(text)?.[1] ?? 0),
		frozen: Number(/(-?\d+) frozen/.exec(text)?.[1] ?? 0)
	};
}

test('record a batch from a waiting kit in two steps', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	const before = await cookieStock(page);

	const waiting = page.getByRole('region', { name: 'Prepped and waiting' });
	const kitLink = waiting.getByRole('link', { name: /Chocolate chip cookies - 1 batch,/ }).first();
	const kitId = new URL((await kitLink.getAttribute('href'))!, page.url()).searchParams.get('kit')!;
	await kitLink.click();
	await expect(page).toHaveURL(/\/batches\/new\?/);
	await expect(page.locator('#batchform')).toHaveAttribute('data-hydrated', 'true');
	await expect(page.getByLabel('Recipe').locator('option:checked')).toHaveText(
		'Chocolate chip cookies'
	);
	await expect(page.locator(`input[name="kit"][value="${kitId}"]`)).toBeChecked();
	await expect(page.getByLabel('Batches', { exact: true })).toHaveValue('1');
	await expect(page.getByLabel('Batches', { exact: true })).toHaveAttribute('readonly', '');
	await expect(page.getByText('Set by the prep kits')).toBeVisible();

	await page.getByRole('button', { name: 'Next' }).click();
	await expect(page.getByLabel('How many came out?')).toHaveValue('24');
	await expect(page.getByText(/^Cost per item about \$/)).toBeVisible();
	await page.getByLabel('Freeze some now').fill('6');
	// While the post is in flight Record batch is disabled, so a double tap records once.
	await postSlowly(page, '**/batches/new*', 'Record batch');
	await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/);
	expect(await wasDisabled(page, '**/batches/new*')).toBe(true);
	await expect(
		page.getByText('Batch recorded - 24 Chocolate chip cookie (6 frozen)')
	).toBeVisible();
	await expect(page.getByText('made 24', { exact: true })).toBeVisible();
	await expect(page.getByText('6 frozen', { exact: true })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Prep kit (1 batch)' })).toBeVisible();

	const after = await cookieStock(page);
	expect(after).toEqual({ fresh: before.fresh + 18, frozen: before.frozen + 6 });
	await expect(
		page.getByRole('region', { name: 'Prepped and waiting' }).locator(`a[href*="${kitId}"]`)
	).toHaveCount(0);
});

test('record a batch without a kit and void it', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	const before = await cookieStock(page);

	await page.getByRole('link', { name: 'Record batch' }).click();
	await expect(page).toHaveURL(/\/batches\/new$/);
	await expect(page.locator('#batchform')).toHaveAttribute('data-hydrated', 'true');
	const next = page.getByRole('button', { name: 'Next' });
	await expect(next).toBeDisabled();
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	for (const box of await page.locator('input[name="kit"]').all()) await box.uncheck();
	const batches = page.getByLabel('Batches', { exact: true });
	await expect(batches).toBeEditable();
	await batches.fill('1');
	// Enter on step 1 goes to step 2.
	await batches.press('Enter');
	const made = page.getByLabel('How many came out?');
	await expect(made).toHaveValue('24');

	// Back keeps everything, and Enter on step 2 never records.
	await made.fill('23');
	await made.press('Enter');
	await expect(page).toHaveURL(/\/batches\/new/);
	await page.getByRole('button', { name: 'Back' }).click();
	await expect(batches).toHaveValue('1');
	await next.click();
	await expect(made).toHaveValue('23');

	// A refused save comes back on step 2 with what was typed.
	await page.getByLabel('Freeze some now').fill('30');
	await page.getByRole('button', { name: 'Record batch' }).click();
	await expect(page.getByRole('alert')).toHaveText("Frozen can't be more than made");
	await expect(made).toHaveValue('23');
	await expect(page.getByLabel('Freeze some now')).toHaveValue('30');

	await made.fill('24');
	await page.getByLabel('Freeze some now').fill('0');
	await page.getByRole('button', { name: 'Record batch' }).click();
	await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/);
	await expect(page.getByText('made 24', { exact: true })).toBeVisible();
	const batchUrl = page.url();
	const batchPath = new URL(batchUrl).pathname;
	expect((await cookieStock(page)).fresh).toBe(before.fresh + 24);

	await page.goto(batchUrl);
	await page.getByRole('button', { name: 'Void batch' }).click();
	await expect(page.getByRole('alert')).toHaveText('Enter a reason');
	await page.getByLabel('Reason').fill('Test');
	await page.getByRole('button', { name: 'Void batch' }).click();
	await expect(page.getByText(/Voided/).first()).toBeVisible();
	await expect(page.getByRole('button', { name: 'Void batch' })).toHaveCount(0);
	expect(await cookieStock(page)).toEqual(before);

	await page.goto('/batches');
	await expect(page.locator(`ul.batches a[href="${batchPath}"]`)).toHaveCount(0);
	await page.getByRole('link', { name: 'With voided' }).click();
	await expect(page.locator(`ul.batches a[href="${batchPath}"]`)).toContainText('Voided');
});

test('Enter before Record batch is live records nothing', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	await page.goto('/batches?voided=1');
	const count = await page.locator('ul.batches li').count();
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/batches/new', { waitUntil: 'domcontentloaded' });
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	const batches = page.getByLabel('Batches', { exact: true });
	await batches.fill('2');
	await batches.press('Enter');
	// A plain reload of step 1 with what was typed; nothing is posted.
	await expect(page).toHaveURL(/\/batches\/new\?.*batches=2/);
	await expect(page.getByLabel('Recipe').locator('option:checked')).toHaveText(
		'Chocolate chip cookies'
	);
	release();
	await page.waitForLoadState('networkidle');
	await page.unroute('**/_app/**/*.js');
	await page.goto('/batches?voided=1');
	await expect(page.locator('ul.batches li')).toHaveCount(count);
});

test('a recipe and batches picked before Record batch is live are kept', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/**/*.js', async (route) => {
		await held;
		await route.continue();
	});
	await page.goto('/batches/new', { waitUntil: 'domcontentloaded' });
	// No recipe yet, so no kits on the page.
	await expect(page.locator('input[name="kit"]')).toHaveCount(0);
	await page.getByLabel('Recipe').selectOption({ label: 'Chocolate chip cookies' });
	await page.getByLabel('Batches', { exact: true }).fill('3');
	release();
	await expect(page.locator('#batchform')).toHaveAttribute('data-hydrated', 'true');
	await page.unroute('**/_app/**/*.js');
	await expect(page.getByLabel('Recipe').locator('option:checked')).toHaveText(
		'Chocolate chip cookies'
	);
	// The recipe's waiting kit is ticked by the usual rule; unticking shows the typed 3.
	const kitBoxes = page.locator('input[name="kit"]');
	await expect(kitBoxes).toHaveCount(1);
	await expect(kitBoxes.first()).toBeChecked();
	await expect(page).toHaveURL(/recipe=.*&kit=/);
	await kitBoxes.first().uncheck();
	await expect(page.getByLabel('Batches', { exact: true })).toHaveValue('3');
	await page.getByRole('button', { name: 'Next' }).click();
	await expect(page.getByLabel('How many came out?')).toHaveValue('72');
});

test('correcting an old expense says how many costs changed', async ({ page }) => {
	await signIn(page, 'Owner', 'correct horse');
	// Two days back: before the kits and batches recorded above. The form starts on the
	// business day (its max), so count back from that rather than from the test machine's UTC date.
	await page.goto('/expenses/new');
	const today = (await page.getByLabel('Date').getAttribute('max'))!;
	const before = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 24 * 60 * 60 * 1000)
		.toISOString()
		.slice(0, 10);
	await page.getByLabel('Date').fill(before);
	await page.getByLabel('Amount').fill('90.00');
	await page.getByLabel('Paid to').fill('Mill');
	await page.getByLabel('Paid to').blur();
	await page.getByRole('button', { name: 'Add items from this purchase' }).click();
	await page
		.getByRole('combobox', { name: 'Item', exact: true })
		.selectOption({ label: 'Flour, all-purpose' });
	await page.getByLabel('How many').fill('1');
	await page.getByLabel('Price each').fill('90.00');
	await page.getByRole('button', { name: 'Save expense' }).click();

	await expect(page).toHaveURL(/\/expenses\/[^/]+\?saved/);
	await expect(page.getByRole('status').filter({ hasText: 'This changed' })).toHaveText(
		/This changed costs for \d+ prep kits? and \d+ batch(es)?/
	);

	// Voiding it puts the costs back, says so, and keeps later expense totals as they were.
	await page.getByText('Void this expense').click();
	await page.getByLabel('Reason').fill('Test');
	await page.getByRole('button', { name: 'Void', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'This changed' })).toHaveText(
		/This changed costs for \d+ prep kits? and \d+ batch(es)?/
	);
	await expect(page.getByText('Voided: Test')).toBeVisible();
});
