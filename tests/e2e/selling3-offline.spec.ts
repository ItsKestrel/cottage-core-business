import { expect, test, type Page } from '@playwright/test';
import { skipTill } from './till';
import type { SyncOp } from '../../src/lib/sync-ops';
import { addStockByHand, expectStock } from './stock';

/** Today's date as the browser's local YYYY-MM-DD, for Booth sales' day view. */
function today(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Runs after selling2-flow.spec.ts (alphabetical, one worker): Owner has PIN 1234. A whole offline
// selling session in one browser context, so the service worker, its caches and the device queue
// carry from step to step. The "So" products are this spec's own, so other specs' stock is untouched.
// It ends signed in, online, out of Selling mode and with nothing waiting on the device.
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
	await page.goto('/login');
	await page.getByLabel('Username').fill('Owner');
	await page.getByLabel('Password').fill('correct horse');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

const tile = (page: Page, name: string) =>
	page.locator('.grid').getByRole('button', { name: new RegExp(`^${name},`) });
const cart = (page: Page) => page.getByRole('region', { name: 'This sale' });
const pay = (page: Page, label: string) =>
	cart(page).getByRole('button', { name: label, exact: true });
const saleToast = (page: Page) => page.getByRole('status').filter({ hasText: /^Sold|undone/ });
const pill = (page: Page, name: string) =>
	page.getByRole('banner').getByRole('button', { name, exact: true });
/** Everything this device saved has reached the server. */
const synced = (page: Page) => expect(page.locator('.grid[data-pending="0"]')).toBeAttached();
const hydrated = (page: Page) => expect(page.locator('.grid[data-hydrated="true"]')).toBeAttached();
const leftOf = async (page: Page, name: string) =>
	Number((await tile(page, name).locator('.left').textContent())!.match(/^(\d+) left$/)![1]);

const ids: Record<string, string> = {};

async function product(page: Page, name: string, price: string, stock: number) {
	await page.goto('/products/new');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Price').fill(price);
	await page.getByRole('button', { name: 'Save product' }).click();
	await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
	ids[name] = page.url().split('/').pop()!;
	await page.goto(page.url().split('?')[0] + '?tab=stock');
	await addStockByHand(page, String(stock), '0.80');
	await expectStock(page, stock, 0);
}

/** Today's rows on Booth sales that list this product. */
async function salesOf(page: Page, name: string) {
	await page.goto(`/reports/sales/booth?p=day&d=${today()}`);
	return page.locator('a.sale').filter({ hasText: name });
}

test.beforeAll(async ({ browser }) => {
	const page = await browser.newPage();
	await signIn(page);
	await product(page, 'So cookie', '2.50', 20);
	await product(page, 'So brownie', '3.00', 10);
	await product(page, 'So scone', '4.00', 6);
	await page.close();
});

test('offline: sell, reload, undo, the offline page, then sync exactly once', async ({
	page,
	context
}) => {
	test.setTimeout(120_000);
	// Every op that reached the server (attempts with no signal fail and are left out), so the
	// synced sale's op can be posted again unchanged.
	const posted: SyncOp[] = [];
	page.on('requestfinished', (req) => {
		if (req.method() === 'POST' && new URL(req.url()).pathname === '/sell/sync')
			posted.push(...((req.postDataJSON() as { ops: SyncOp[] }).ops ?? []));
	});

	// 1. Selling mode, with the service worker in control and /sell in its cache.
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await page.evaluate(() => navigator.serviceWorker.ready);
	if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
	// The first visit came before the worker took over, so it was not cached: load it through it.
	await page.reload();
	await hydrated(page);
	await expect.poll(() => page.evaluate(async () => !!(await caches.match('/sell')))).toBe(true);
	await synced(page);
	const cookieLeft = await leftOf(page, 'So cookie');

	// 2. No signal.
	await context.setOffline(true);
	await expect(pill(page, 'Offline')).toBeVisible();

	// 3. A sale waits on the device.
	await tile(page, 'So cookie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText(/^Sold 1 So cookie/);
	await expect(pill(page, 'Offline · 1 waiting')).toBeVisible();
	await expect(tile(page, 'So cookie')).toContainText(`${cookieLeft - 1} left`);

	// 4. Reloading with no signal: the service worker serves the cached selling screen, and the
	// waiting sale is still on the device. (This also proves setOffline cuts the worker's fetches.)
	await page.reload();
	await hydrated(page);
	await expect(pill(page, 'Offline · 1 waiting')).toBeVisible();

	// 5. A brownie sold and undone before it synced: it never leaves the device.
	await tile(page, 'So brownie').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText(/^Sold 1 So brownie/);
	await expect(pill(page, 'Offline · 2 waiting')).toBeVisible();
	await saleToast(page).getByRole('button', { name: 'Undo' }).click();
	await expect(saleToast(page)).toContainText('Sale undone');
	await expect(pill(page, 'Offline · 1 waiting')).toBeVisible();

	// 6. Other pages are never cached: the offline page, and its way back.
	await page.goto('/items');
	await expect(page).toHaveTitle('No connection');
	await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible();
	await page.getByRole('link', { name: 'Back to selling' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await hydrated(page);
	await expect(pill(page, 'Offline · 1 waiting')).toBeVisible();
	expect(posted).toHaveLength(0);

	// 7. Back online: the queue drains.
	await context.setOffline(false);
	await expect(pill(page, 'Online')).toBeVisible({ timeout: 20_000 });
	await synced(page);

	// 8. Exactly one cookie sale reached the server, and no brownie sale.
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	const cookies = await salesOf(page, 'So cookie');
	await expect(cookies).toHaveCount(1);
	await expect(page.locator('a.sale').filter({ hasText: 'So brownie' })).toHaveCount(0);
	await cookies.click();
	await expect(page).toHaveURL(/\/reports\/sales\/booth\/[0-9a-f-]{36}(\?.*)?$/);
	const saleId = new URL(page.url()).pathname.split('/').pop()!;
	const sales = posted.filter((op) => op.kind === 'sale');
	expect(sales.map((op) => op.id)).toEqual([saleId]);
	await page.goto(`/products/${ids['So cookie']}?tab=stock`);
	await expectStock(page, cookieLeft - 1, 0);

	// 9. Idempotency: the same op posted again is ok and changes nothing.
	const op = sales[0];
	expect(op).toMatchObject({
		kind: 'sale',
		lines: [{ kind: 'product', productId: ids['So cookie'], qty: 1 }]
	});
	const res = await page.request.post('/sell/sync', {
		data: { ops: [op] },
		headers: { 'content-type': 'application/json' }
	});
	expect(res.status()).toBe(200);
	expect((await res.json()).results).toMatchObject([{ id: saleId, status: 'ok' }]);
	await expect(await salesOf(page, 'So cookie')).toHaveCount(1);
	await page.goto(`/products/${ids['So cookie']}?tab=stock`);
	await expectStock(page, cookieLeft - 1, 0);

	// 10. Signing out clears the cached selling screen: offline, /sell is the offline page.
	await page.goto('/');
	await page.getByRole('button', { name: 'Sign out', exact: true }).click();
	await expect(page).toHaveURL(/\/login/);
	await expect
		.poll(() =>
			page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('sell-')))
		)
		.toEqual([]);
	await context.setOffline(true);
	await page.goto('/sell');
	await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible();
	await context.setOffline(false);
	await signIn(page);
});

test('End of day: sales still waiting come off the counts, and a lost save keeps the form and saves once', async ({
	page
}) => {
	await signIn(page);
	await page.goto('/sell');
	await hydrated(page);
	await synced(page);
	const banner = page.getByRole('banner');

	// The server can't take sales for now: two scones wait on the device.
	await page.route('**/sell/sync', (route) => route.fulfill({ status: 503, body: 'Down' }));
	await tile(page, 'So scone').click();
	await tile(page, 'So scone').click();
	await pay(page, 'Card').click();
	await expect(saleToast(page)).toContainText(/^Sold 2 So scone/);
	await expect(pill(page, 'Online · 1 waiting')).toBeVisible();

	// End of day counts what the device has sold: 6 on the server, 2 of them waiting here.
	await banner.getByRole('link', { name: 'End of day' }).click();
	await expect(page).toHaveURL(/\/sell\/leftovers$/);
	await expect(page.getByText('1 sale still waiting to sync')).toBeVisible();
	const row = page.locator('li').filter({ hasText: 'So scone' });
	await expect(row).toContainText('4 fresh');
	await expect(row.getByLabel('Qty')).toHaveValue('4');
	await row.getByLabel('Qty').fill('3');
	await row.getByLabel('Outcome').selectOption('frozen');

	// The first save reaches the server, but its answer is lost on the way back.
	let saves = 0;
	await page.route(
		(url) =>
			url.pathname === '/api/action' && url.searchParams.get('url') === '/sell/leftovers?/save',
		async (route) => {
			if (route.request().method() !== 'POST' || saves++ > 0) return route.continue();
			await route.fetch();
			await route.abort('connectionreset');
		}
	);
	const saveId = await page.locator('input[name="saveId"]').inputValue();
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByRole('alert')).toHaveText(
		'Not saved - check the connection and try again'
	);
	await expect(page).toHaveURL(/\/sell\/leftovers$/);
	await expect(row.getByLabel('Qty')).toHaveValue('3');
	await expect(row.getByLabel('Outcome')).toHaveValue('frozen');
	await expect(page.locator('input[name="saveId"]')).toHaveValue(saveId);

	// The retry sends the same id: the server applies it once.
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page).toHaveURL(/\/sell$/);
	await expect(page.getByRole('status').filter({ hasText: 'Saved leftovers' })).toBeVisible();
	expect(saves).toBe(2);

	// Back to normal: the sale drains, then leave Selling mode and check the stock.
	await page.unroute('**/sell/sync');
	await page.reload();
	await hydrated(page);
	await synced(page);
	await page.getByRole('link', { name: 'Exit' }).click();
	await page.getByLabel('PIN').fill('1234');
	await page.getByRole('button', { name: 'Leave' }).click();
	await expect(page).toHaveURL(/\/$/);
	await page.goto(`/products/${ids['So scone']}?tab=stock`);
	await expectStock(page, 1, 3);
});

test('offline: start an event on the selling screen, sell in it, and both sync', async ({
	page,
	context
}) => {
	test.setTimeout(90_000);
	const banner = page.getByRole('banner');
	try {
		// No event is on today (the earlier specs archived theirs).
		await signIn(page);
		await page.goto('/sell');
		await hydrated(page);
		await synced(page);

		// Storage that refuses the event says so, and No event is still there to tap.
		await page.evaluate(() => {
			const w = window as unknown as { realPut: unknown };
			w.realPut = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = () => {
				throw new DOMException('full', 'QuotaExceededError');
			};
		});
		await pill(page, 'No event').click();
		await page.getByRole('button', { name: 'New event' }).click();
		await page.getByLabel('Event name').fill('Broken');
		await page.getByRole('button', { name: 'Start event' }).click();
		const chooser = page.getByRole('dialog', { name: 'Which event?' });
		await expect(chooser.getByRole('alert')).toHaveText("Couldn't save the event on this device");
		await chooser.getByRole('button', { name: 'No event' }).click();
		await expect(chooser).toBeHidden();
		await expect(pill(page, 'No event')).toBeVisible();
		await page.evaluate(() => {
			const w = window as unknown as { realPut: typeof IDBObjectStore.prototype.put };
			IDBObjectStore.prototype.put = w.realPut;
		});

		await context.setOffline(true);
		await expect(pill(page, 'Offline')).toBeVisible();

		// The event pill is a button even with nothing scheduled; New event needs only a name.
		await pill(page, 'No event').click();
		const sheet = page.getByRole('dialog', { name: 'Which event?' });
		await sheet.getByRole('button', { name: 'New event' }).click();
		const naming = page.getByRole('dialog', { name: 'New event' });
		await naming.getByLabel('Event name').fill('Pop-up');
		await naming.getByRole('button', { name: 'Start event' }).click();
		await expect(naming).toBeHidden();
		await expect(pill(page, 'Pop-up')).toBeVisible();
		// A new event's till has no starting cash yet: the question shows, and Skip holds.
		await skipTill(page);

		// A sale in it waits on the device, behind the event.
		await tile(page, 'So cookie').click();
		await pay(page, 'Card').click();
		await expect(saleToast(page)).toContainText(/^Sold 1 So cookie/);
		await expect(pill(page, 'Offline · 2 waiting')).toBeVisible();

		// Back online: the event and the sale reach the server, and the pick still holds.
		await context.setOffline(false);
		await expect(pill(page, 'Online')).toBeVisible({ timeout: 20_000 });
		await synced(page);
		await expect(pill(page, 'Pop-up')).toBeVisible();
		// Reloaded from the server with nothing waiting: Pop-up is one of today's events there.
		await page.reload();
		await hydrated(page);
		await synced(page);
		await expect(pill(page, 'Pop-up')).toBeVisible();
		await skipTill(page);

		// The sale belongs to it.
		await banner.getByRole('link', { name: 'Exit' }).click();
		await page.getByLabel('PIN').fill('1234');
		await page.getByRole('button', { name: 'Leave' }).click();
		await expect(page).toHaveURL(/\/$/);
		await page.goto(`/reports/sales/booth?p=day&d=${today()}`);
		await page.getByLabel('Event', { exact: true }).selectOption({ label: 'Pop-up' });
		await expect(page).toHaveURL(/event=/);
		const card = page.locator('a.sale').filter({ hasText: 'So cookie' });
		await expect(card).toHaveCount(1);
	} finally {
		// Archive it, even if the test failed, so later specs are not tagged with it.
		try {
			await context.setOffline(false);
			await page.goto('/sell/exit');
			if (await page.getByLabel('PIN').isVisible()) {
				await page.getByLabel('PIN').fill('1234');
				await page.getByRole('button', { name: 'Leave' }).click();
				await expect(page).not.toHaveURL(/\/sell/);
			}
			await page.goto('/calendar?show=events');
			const links = await page.getByRole('link', { name: /Pop-up/ }).all();
			const urls = await Promise.all(links.map((l) => l.getAttribute('href')));
			for (const href of urls) {
				await page.goto(new URL(href!, page.url()).pathname);
				await expect(page.locator('.top[data-hydrated="true"]')).toBeAttached();
				await page.getByLabel('More actions').click();
				await page.getByRole('button', { name: 'Archive event' }).click();
				await expect(page).toHaveURL(/\/calendar$/);
			}
		} catch (e) {
			console.error('cleanup: archiving the Pop-up event failed', e);
		}
	}
});

test('offline: the app opens to the selling screen when its start page is unreachable', async ({
	page,
	context
}) => {
	try {
		await signIn(page);
		await page.goto('/sell');
		await hydrated(page);
		await page.evaluate(() => navigator.serviceWorker.ready);
		if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await page.reload();
		await hydrated(page);
		await expect.poll(() => page.evaluate(async () => !!(await caches.match('/sell')))).toBe(true);
		await synced(page);

		await context.setOffline(true);
		await page.goto('/');
		await expect(page).toHaveURL(/\/sell$/);
		await hydrated(page);
		await expect(page.locator('.grid')).toBeVisible();
		await context.setOffline(false);

		// Wi-Fi off on Android: the start page's request hangs instead of failing at once. The
		// app still opens to selling after the same wait /sell gives the network.
		await context.route(
			(url) => url.pathname === '/',
			() => {
				/* never answered */
			}
		);
		const started = Date.now();
		await page.goto('/', { timeout: 15_000 });
		await expect(page).toHaveURL(/\/sell$/);
		expect(Date.now() - started).toBeLessThan(10_000);
		await hydrated(page);
		await expect(page.locator('.grid')).toBeVisible();
	} finally {
		await context.unrouteAll({ behavior: 'ignoreErrors' });
		await context.setOffline(false);
		try {
			await page.goto('/sell/exit');
			if (await page.getByLabel('PIN').isVisible()) {
				await page.getByLabel('PIN').fill('1234');
				await page.getByRole('button', { name: 'Leave' }).click();
				await expect(page).not.toHaveURL(/\/sell/);
			}
		} catch (e) {
			console.error('cleanup: leaving Selling mode failed', e);
		}
	}
});

test('offline: going back to the selling screen from End of day works from the device', async ({
	page,
	context
}) => {
	test.setTimeout(90_000);
	try {
		await signIn(page);
		await page.goto('/sell');
		await hydrated(page);
		await page.evaluate(() => navigator.serviceWorker.ready);
		if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await page.reload();
		await hydrated(page);
		await synced(page);
		// The screen's own data and its bar's, each kept once whatever the request looked like.
		for (const key of ['/api/load?key=page%3A%2Fsell', '/api/load?key=layout%3A%2Fsell'])
			await expect
				.poll(() => page.evaluate(async (k) => !!(await caches.match(k)), key), { message: key })
				.toBe(true);
		const cookieLeft = await leftOf(page, 'So cookie');

		// End of day while there is a signal, then the signal drops.
		await page.getByRole('banner').getByRole('link', { name: 'End of day' }).click();
		await expect(page).toHaveURL(/\/sell\/leftovers$/);
		await expect(page.getByRole('heading', { name: 'End of day' })).toBeVisible();
		await page.evaluate(() => ((window as unknown as { stay: number }).stay = 1));
		await context.setOffline(true);
		await expect(pill(page, 'Offline')).toBeVisible();

		// Back to selling, in the app (not a page load): the screen comes from the device.
		await page.getByRole('link', { name: 'Back to selling' }).click();
		await expect(page).toHaveURL(/\/sell$/);
		await hydrated(page);
		expect(await page.evaluate(() => (window as unknown as { stay?: number }).stay)).toBe(1);
		await expect(page.getByRole('heading', { name: 'No connection' })).toHaveCount(0);
		await expect(tile(page, 'So cookie')).toContainText(`${cookieLeft} left`);

		// And it sells, with the sale waiting on the device.
		await tile(page, 'So cookie').click();
		await pay(page, 'Card').click();
		await expect(saleToast(page)).toContainText(/^Sold 1 So cookie/);
		await expect(pill(page, 'Offline · 1 waiting')).toBeVisible();

		await context.setOffline(false);
		await expect(pill(page, 'Online')).toBeVisible({ timeout: 20_000 });
		await synced(page);
	} finally {
		await context.setOffline(false);
		try {
			await page.goto('/sell/exit');
			if (await page.getByLabel('PIN').isVisible()) {
				await page.getByLabel('PIN').fill('1234');
				await page.getByRole('button', { name: 'Leave' }).click();
				await expect(page).not.toHaveURL(/\/sell/);
			}
		} catch (e) {
			console.error('cleanup: leaving Selling mode failed', e);
		}
	}
});
