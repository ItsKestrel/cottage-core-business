import { isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { sales } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { setTill } from '../../src/lib/core/selling/till';
import { archiveEvent, createEvent, getEvent } from '../../src/lib/core/events/events';
import { menuLines, setMenuQty } from '../../src/lib/core/events/menu';
import { eventSaleCount } from '../../src/lib/core/reports/events';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createOrder } from '../../src/lib/core/orders/orders';
import { addSupply, listSupplies, setCameBack } from '../../src/lib/core/events/supplies';
import { todayYmd } from '../../src/lib/dates';
import { addDays } from '../../src/lib/month-grid';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load, actions } from '../../src/routes/(app)/events/[id]/+page.server';
import {
	load as editLoad,
	actions as editActions
} from '../../src/routes/(app)/events/[id]/edit/+page.server';
import {
	load as newLoad,
	actions as newActions
} from '../../src/routes/(app)/events/new/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Fn = (e: unknown) => Promise<any>;
const page = (id: string, query = '') =>
	(load as unknown as Fn)({
		params: { id },
		url: new URL(`http://localhost/events/${id}${query}`)
	});
const post = async (fn: unknown, values: Record<string, string>, id?: string) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return await (fn as Fn)({
		request: new Request('http://localhost/events', { method: 'POST', body: fd }),
		params: { id },
		url: new URL('http://localhost/events'),
		locals: {}
	});
};
const redirected = async (p: unknown) => {
	try {
		await p;
	} catch (e) {
		if (isRedirect(e)) return e.location;
		throw e;
	}
	throw new Error('did not redirect');
};
/** "Nov 14". */
const md = (ymd: string) =>
	new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(
		new Date(`${ymd}T12:00:00Z`)
	);

let today: string;
let card: string;
beforeEach(async () => {
	db = openDb(':memory:');
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	today = todayYmd('UTC');
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});

const product = async (name: string, priceCents: number) =>
	await createProduct(db, { name, priceCents, taxable: false, forSale: true });

async function sell(eventId: string, productId: string, qty = 1, costCents?: number) {
	const s = await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: Date.now(),
		eventId,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId, qty, discount: null }],
		userId: null
	});
	if (costCents !== undefined)
		await db.update(sales).set({ costCents }).where(eq(sales.id, s.id)).run();
	return s;
}

describe('event page', () => {
	it('before: Plan card, booth fee Record, last time with best seller, no tiles', async () => {
		const cookie = await product('Choc chip cookie', 200);
		const loaf = await product('Sourdough loaf', 800);
		const last = await createEvent(db, {
			name: ' saturday farmers market ',
			date: addDays(today, -7)
		});
		await sell(last.id, cookie.id, 5);
		await sell(last.id, loaf.id, 2);
		const ev = await createEvent(db, {
			name: 'Saturday Farmers Market',
			date: addDays(today, 4),
			startTime: '08:00',
			endTime: '13:00',
			location: 'Main St lot',
			boothFeeCents: 3500,
			taxRateBps: 825,
			notes: 'Bring the second table.'
		});
		await setMenuQty(db, ev.id, cookie.id, 24);
		const d = await page(ev.id);
		expect(d.tab).toBe('overview');
		expect(d.phase).toBe('before');
		expect(d.checkoutHref).toBeNull();
		expect(d.header).toMatchObject({
			name: 'Saturday Farmers Market',
			editHref: `/events/${ev.id}/edit`,
			backHref: '/calendar',
			backLabel: 'Calendar'
		});
		expect(d.header.subText).toMatch(/^\w{3} \w{3} \d{1,2} · 8 AM–1 PM · Main St lot · in 4 days$/);
		expect(d.planCard).toMatchObject({ productCount: 1, itemCount: 24 });
		expect(d.boothFee).toEqual({ text: '$35.00', recorded: false, href: null });
		expect(d.lastTime).toMatchObject({
			date: last.date,
			dateText: md(last.date),
			href: `/events/${last.id}`,
			salesText: '$26.00',
			bestSeller: 'Choc chip cookie'
		});
		expect(d.tiles).toBeNull();
		expect(d.details).toMatchObject({
			taxText: '8.25% (this event)',
			boothFeeText: '$35.00',
			notes: 'Bring the second table.'
		});
	});

	it('says Today and Tomorrow, and the back param comes back', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 1) });
		expect((await page(ev.id)).header.subText).toMatch(/ · Tomorrow$/);
		const t = await createEvent(db, { name: 'Fair', date: today });
		const d = await page(t.id, `?back=${encodeURIComponent('/')}`);
		expect(d.header.subText).toMatch(/^\w{3} \w{3} \d{1,2} · Today$/);
		expect(d.header).toMatchObject({ backHref: '/', backLabel: 'Home' });
		expect((await page(t.id, '?back=https://evil.example')).header.backHref).toBe('/calendar');
	});

	it('on the day: Open Checkout and tiles both show', async () => {
		const p = await product('Cake', 1000);
		const ev = await createEvent(db, { name: 'Fair', date: today });
		await sell(ev.id, p.id);
		const d = await page(ev.id);
		expect(d.phase).toBe('day');
		expect(d.checkoutHref).toBe('/sell');
		expect(d.planCard).toBeNull();
		expect(d.tiles).toMatchObject({ salesText: '$10.00', changeText: null });
		expect(d.howItWent.saleCountText).toBe('1 sale');
		expect(d.details.taxText).toBe('Default rate');
	});

	it('after: tiles with change vs the last same-name event, and the sale count', async () => {
		const small = await product('Bar', 1200);
		const big = await product('Platter', 5200);
		const whole = await product('Whole', 38000);
		const last = await createEvent(db, { name: 'Market', date: addDays(today, -10) });
		await sell(last.id, whole.id);
		const ev = await createEvent(db, {
			name: 'Market',
			date: addDays(today, -3),
			boothFeeCents: 3500
		});
		for (let i = 0; i < 30; i++) await sell(ev.id, small.id);
		await sell(ev.id, big.id);
		const voided = await sell(ev.id, big.id);
		await voidSale(db, voided.id, 'twice', Date.now());
		const d = await page(ev.id);
		expect(d.phase).toBe('after');
		expect(d.checkoutHref).toBeNull();
		expect(d.tiles).toMatchObject({
			salesText: '$412.00',
			changeText: `▲ 8% vs ${md(last.date)}`
		});
		expect(await eventSaleCount(db, ev.id)).toBe(31);
		expect(d.howItWent).toMatchObject({
			salesText: '$412.00',
			saleCountText: '31 sales',
			salesHref: `/reports/sales/booth?p=day&d=${ev.date}&event=${ev.id}`,
			// No costs were set on these sales.
			costsMissing: true
		});
		expect(d.howItWent.boothFee).toMatchObject({ recorded: false, text: '$35.00' });
	});

	it('the event page shows supplies used', async () => {
		const ev = await createEvent(db, { name: 'Market', date: today });
		expect((await page(ev.id)).howItWent.suppliesText).toBeNull();
		const napkins = (
			await createItem(db, {
				name: 'Napkins',
				kind: 'supply',
				dimension: 'count',
				displayUnit: 'each'
			})
		).id;
		await recordOpening(db, {
			itemId: napkins,
			qtyBase: 100,
			unitCostCents: 2,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
		await addSupply(
			db,
			ev.id,
			{ itemId: napkins, containers: 1, qtyEach: 100, unit: 'each' },
			{ today, userId: null, now: Date.now() }
		);
		await setCameBack(db, (await listSupplies(db, ev.id))[0].id, [1], null, Date.now() + 1000);
		expect((await page(ev.id)).howItWent.suppliesText).toBe('$1.50');
	});

	it('a drop reads ▼ and the same reads —', async () => {
		const p = await product('Cake', 1000);
		const last = await createEvent(db, { name: 'Market', date: addDays(today, -10) });
		await sell(last.id, p.id, 4);
		const ev = await createEvent(db, { name: 'Market', date: addDays(today, -3) });
		await sell(ev.id, p.id, 3);
		expect((await page(ev.id)).tiles.changeText).toBe(`▼ 25% vs ${md(last.date)}`);
		await sell(ev.id, p.id, 1);
		expect((await page(ev.id)).tiles.changeText).toBe(`— vs ${md(last.date)}`);
	});

	it('no change line when there is no earlier event or either is 0', async () => {
		const p = await product('Cake', 1000);
		const first = await createEvent(db, { name: 'Market', date: addDays(today, -10) });
		await sell(first.id, p.id);
		expect((await page(first.id)).tiles.changeText).toBeNull();
		const ev = await createEvent(db, { name: 'Market', date: addDays(today, -3) });
		expect((await page(ev.id)).tiles.changeText).toBeNull();
		// An earlier same-name event with no sales.
		const a = await createEvent(db, { name: 'Fair', date: addDays(today, -9) });
		const b = await createEvent(db, { name: 'Fair', date: addDays(today, -2) });
		await sell(b.id, p.id);
		expect((await page(b.id)).tiles.changeText).toBeNull();
		expect((await page(b.id)).lastTime).toMatchObject({ date: a.date, bestSeller: null });
	});

	it('gross profit is salesCents − cogsCents and its share of sales', async () => {
		const p = await product('Platter', 41200);
		const ev = await createEvent(db, { name: 'Market', date: addDays(today, -1) });
		await sell(ev.id, p.id, 1, 15200);
		const d = await page(ev.id);
		expect(d.tiles).toMatchObject({
			grossText: '$260.00',
			grossPctText: '63% of sales',
			profitText: '$260.00'
		});
	});

	it('a recorded booth fee links to its expense', async () => {
		const ev = await createEvent(db, {
			name: 'Fair',
			date: addDays(today, 2),
			boothFeeCents: 3500
		});
		const r = await post(actions.boothFee, {}, ev.id);
		expect(r).toEqual({ boothFeeRecorded: true });
		const d = await page(ev.id);
		expect(d.boothFee).toMatchObject({ text: '$35.00', recorded: true });
		expect(d.boothFee.href).toMatch(/^\/expenses\/[0-9a-f-]{36}$/);
		expect(
			(await page((await createEvent(db, { name: 'X', date: today })).id)).boothFee
		).toBeNull();
	});

	it("an event's page shows its till and takes a correction", async () => {
		const e = await createEvent(db, { name: 'Fair', date: today });
		const cash = (await listPaymentTypes(db)).find((t) => t.isCash)!.id;
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.now(),
			eventId: e.id,
			paymentTypeId: cash,
			saleDiscount: null,
			lines: [
				{ kind: 'other', description: 'Pie', amountCents: 1200, taxable: false, discount: null }
			],
			userId: null
		});
		expect((await page(e.id)).till.lines.map((l: { label: string }) => l.label)).toEqual([
			'Started with',
			'+ Cash sales',
			'Expected',
			'Counted'
		]);
		expect(await post(actions.till, { start: '100', counted: '111' }, e.id)).toEqual({
			tillSaved: true
		});
		const lines = (await page(e.id)).till.lines.map(
			(l: { label: string; text: string }) => `${l.label} ${l.text}`
		);
		expect(lines).toContain('Expected $112.00');
		expect(lines).toContain('Short −$1.00');
		const bad = await post(actions.till, { start: 'abc', counted: '' }, e.id);
		expect(bad.status).toBe(400);
		expect(bad.data).toEqual({ tillError: 'Enter an amount like 100 or 100.00' });
		expect((await page(e.id)).till.startInput).toBe('100.00');
	});

	it('a correction from a page drawn earlier keeps a count that landed since', async () => {
		const e = await createEvent(db, { name: 'Fair', date: today });
		expect(
			await post(actions.till, { start: '100', startWas: '', counted: '', countedWas: '' }, e.id)
		).toEqual({ tillSaved: true });
		// A phone's count syncs; the page still shows Counted blank.
		await setTill(db, {
			eventId: e.id,
			day: today,
			field: 'counted',
			cents: 9800,
			at: Date.now(),
			userId: null
		});
		await post(
			actions.till,
			{ start: '120', startWas: '100.00', counted: '', countedWas: '' },
			e.id
		);
		expect((await page(e.id)).till.startInput).toBe('120.00');
		expect((await page(e.id)).till.countedInput).toBe('98.00');
	});

	it('an event still ahead shows no till until one is started', async () => {
		const e = await createEvent(db, { name: 'Later', date: addDays(today, 3) });
		expect((await page(e.id)).till).toBeNull();
	});

	it('the Plan tab is chosen by ?tab=plan', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: today });
		expect((await page(ev.id, '?tab=plan')).tab).toBe('plan');
		expect((await page(ev.id, '?tab=junk')).tab).toBe('overview');
	});

	it('an archived event is not found', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: today });
		await archiveEvent(db, ev.id);
		await expect(page(ev.id)).rejects.toThrow();
	});

	it('archive redirects to /calendar', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: today });
		expect(await redirected(Promise.resolve().then(() => post(actions.archive, {}, ev.id)))).toBe(
			'/calendar'
		);
		expect((await getEvent(db, ev.id))!.archivedAt).not.toBeNull();
	});
});

describe('the Plan tab', () => {
	it('setQty saves, and 0 removes', async () => {
		const p = await product('Cookie', 300);
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 7) });
		expect(await post(actions.setQty, { product: p.id, qty: '36' }, ev.id)).toEqual({
			planSaved: true
		});
		expect((await menuLines(db, ev.id)).map((l) => [l.productId, l.qty])).toEqual([[p.id, 36]]);
		const d = await page(ev.id, '?tab=plan');
		expect(d.plan.rows).toMatchObject([{ productId: p.id, bring: 36, short: 36 }]);
		await post(actions.setQty, { product: p.id, qty: '0' }, ev.id);
		expect(await menuLines(db, ev.id)).toEqual([]);
	});

	it("a later event's plan counts what an earlier event brings; a past event doesn't", async () => {
		const p = await product('Cookie', 300);
		await addStockByHand(db, {
			productId: p.id,
			qty: 5,
			unitCostCents: 100,
			frozen: false,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
		const a = await createEvent(db, { name: 'Fair', date: addDays(today, 3) });
		const b = await createEvent(db, { name: 'Market', date: addDays(today, 7) });
		const past = await createEvent(db, { name: 'Old fair', date: addDays(today, -3) });
		for (const ev of [a, b, past]) await setMenuQty(db, ev.id, p.id, 4);
		expect((await page(a.id, '?tab=plan')).plan.rows[0]).toMatchObject({
			packagedFree: 5,
			short: 0
		});
		expect((await page(b.id, '?tab=plan')).plan.rows[0]).toMatchObject({
			packagedFree: 1,
			short: 3
		});
		expect((await page(past.id, '?tab=plan')).plan.rows[0]).toMatchObject({
			packagedFree: 5,
			short: 0
		});
	});

	it('held for counts only orders, not what an earlier event brings', async () => {
		const p = await product('Cookie', 300);
		await addStockByHand(db, {
			productId: p.id,
			qty: 6,
			unitCostCents: 100,
			frozen: false,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
		await createOrder(
			db,
			{
				customer: { name: 'Quinn' },
				dueDate: addDays(today, 1),
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
				status: 'confirmed'
			},
			null,
			Date.now()
		);
		const a = await createEvent(db, { name: 'Fair', date: addDays(today, 3) });
		const b = await createEvent(db, { name: 'Market', date: addDays(today, 7) });
		await setMenuQty(db, a.id, p.id, 4);
		await setMenuQty(db, b.id, p.id, 4);
		const row = (await page(b.id, '?tab=plan')).plan.rows[0];
		expect(row).toMatchObject({ packagedFree: 1, short: 3 });
		expect(row.heldText).toMatch(/^1 held for #\d+ Quinn$/);
	});

	it('setQty with a bad amount fails 400 with "Enter 0 to 9999"', async () => {
		const p = await product('Cookie', 300);
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 7) });
		await setMenuQty(db, ev.id, p.id, 12);
		const saved = async () => (await menuLines(db, ev.id)).map((l) => [l.productId, l.qty]);
		for (const qty of ['', '-1', '1.5', '10000', 'abc']) {
			const r = await post(actions.setQty, { product: p.id, qty }, ev.id);
			expect(r.status).toBe(400);
			expect(r.data).toMatchObject({ planError: 'Enter 0 to 9999', product: p.id });
			expect(await saved()).toEqual([[p.id, 12]]);
		}
		const r = await post(actions.setQty, { product: 'nope', qty: '3' }, ev.id);
		expect(r.status).toBe(400);
		expect(r.data.planError).toBe('Product not found');
		expect(await saved()).toEqual([[p.id, 12]]);
	});

	it("copyLast copies last time's amounts", async () => {
		const cookie = await product('Cookie', 300);
		const loaf = await product('Loaf', 800);
		const last = await createEvent(db, { name: 'Market', date: addDays(today, -7) });
		await sell(last.id, cookie.id, 31);
		await sell(last.id, loaf.id, 10);
		const ev = await createEvent(db, { name: 'Market', date: addDays(today, 7) });
		await setMenuQty(db, ev.id, cookie.id, 5);
		expect((await page(ev.id, '?tab=plan')).plan.canCopy).toBe(true);
		expect(await post(actions.copyLast, {}, ev.id)).toEqual({ copied: { added: 1, updated: 1 } });
		expect((await menuLines(db, ev.id)).map((l) => [l.name, l.qty])).toEqual([
			['Cookie', 31],
			['Loaf', 10]
		]);
	});

	it('addable leaves out products already on the menu', async () => {
		const cookie = await product('Cookie', 300);
		const loaf = await product('Loaf', 800);
		const bar = await product('Bar', 500);
		await createProduct(db, { name: 'Hidden', priceCents: 100, taxable: false, forSale: false });
		const last = await createEvent(db, { name: 'Market', date: addDays(today, -7) });
		await sell(last.id, loaf.id, 10);
		const ev = await createEvent(db, { name: 'Market', date: addDays(today, 7) });
		await setMenuQty(db, ev.id, cookie.id, 12);
		expect((await page(ev.id, '?tab=plan')).addable).toEqual([
			{ id: bar.id, name: 'Bar', soldLast: null },
			{ id: loaf.id, name: 'Loaf', soldLast: 10 }
		]);
	});
});

describe('edit and new event', () => {
	it('edit route saves and redirects to the event; validation errors stay on the edit page', async () => {
		const ev = await createEvent(db, { name: 'Old', date: '2026-05-02', taxRateBps: 650 });
		const d = await (editLoad as unknown as Fn)({
			params: { id: ev.id },
			url: new URL(`http://localhost/events/${ev.id}/edit`)
		});
		expect(d.values).toMatchObject({ name: 'Old', taxRatePercent: '6.5' });
		expect(d.cancelHref).toBe(`/events/${ev.id}`);
		const loc = await redirected(
			post(editActions.default, { name: 'New', date: '2026-05-03' }, ev.id)
		);
		expect(loc).toBe(`/events/${ev.id}`);
		expect(await getEvent(db, ev.id)).toMatchObject({ name: 'New', taxRateBps: null });
		const r = await post(editActions.default, { name: 'New', date: '' }, ev.id);
		expect(r.status).toBe(400);
		expect(r.data.fields.date).toBe('Enter a date');
		expect(r.data.values.name).toBe('New');
	});

	it('new event redirects to ?tab=plan', async () => {
		const loc = await redirected(post(newActions.default, { name: 'Fair', date: today }));
		expect(loc).toMatch(/^\/events\/[0-9a-f-]{36}\?tab=plan$/);
	});

	it('pastEvents lists one per name, newest first, with the date blank', async () => {
		await createEvent(db, {
			name: 'Saturday Farmers Market',
			date: addDays(today, -14),
			location: 'Old lot'
		});
		await createEvent(db, {
			name: ' saturday farmers market',
			date: addDays(today, -7),
			startTime: '08:00',
			location: 'Main St lot',
			boothFeeCents: 3500,
			taxRateBps: 825
		});
		await createEvent(db, { name: 'Holiday Fair', date: addDays(today, -3) });
		await createEvent(db, { name: 'Future Fair', date: addDays(today, 5) });
		const gone = await createEvent(db, { name: 'Gone', date: addDays(today, -1) });
		await archiveEvent(db, gone.id);
		const d = await (newLoad as unknown as Fn)({ url: new URL('http://localhost/events/new') });
		expect(d.today).toBe(today);
		expect(d.pastEvents.map((p: { label: string }) => p.label)).toEqual([
			`Holiday Fair (${md(addDays(today, -3))})`,
			`saturday farmers market (${md(addDays(today, -7))})`
		]);
		expect(d.pastEvents[1].values).toEqual({
			name: 'saturday farmers market',
			date: '',
			startTime: '08:00',
			endTime: '',
			location: 'Main St lot',
			boothFee: '35.00',
			taxRatePercent: '8.25',
			notes: ''
		});
	});
});
