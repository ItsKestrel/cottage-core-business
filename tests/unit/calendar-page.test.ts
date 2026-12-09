import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { isRedirect } from '@sveltejs/kit';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { eventSummary } from '../../src/lib/core/reports/events';
import { formatMoney } from '../../src/lib/money';
import { createEvent } from '../../src/lib/core/events/events';
import { createOrder } from '../../src/lib/core/orders/orders';
import { cancelOrder, recordPayment } from '../../src/lib/core/orders/payments';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { todayYmd } from '../../src/lib/dates';
import { addDays } from '../../src/lib/month-grid';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/calendar/page.backend';
import { load as eventsLoad } from '../../src/routes/(app)/events/page.backend';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;
const page = (query = '') => load(testEvent({ db, url: '/calendar' + query })) as Promise<any>;

let today: string;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
	today = todayYmd('UTC');
});

const order = async (name: string, dueDate: string, priceCents = 4000) =>
	await createOrder(
		db,
		{
			customer: { name },
			dueDate,
			dueTime: '14:00',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{
					kind: 'custom',
					description: 'Cake',
					qty: 1,
					priceCents,
					recipeId: null,
					taxable: false,
					discount: null
				}
			]
		},
		null,
		Date.now()
	);

describe('calendar page', () => {
	it('groups upcoming by day with an order’s status and balance, overdue on top', async () => {
		const soon = addDays(today, 2);
		await createEvent(db, {
			name: 'Holiday Market',
			date: soon,
			startTime: '09:00',
			endTime: '14:00',
			location: 'Town Square'
		});
		await order('Ana Ortiz', soon);
		await order('Sam Lee', addDays(today, -1), 1800);
		const data = await page();
		expect(data.view).toBeNull();
		expect(data.list.overdue).toHaveLength(1);
		expect(data.list.overdue[0]).toMatchObject({
			title: '#2 Sam Lee',
			overdue: true,
			balanceText: '$18.00 due'
		});
		expect(data.list.days).toHaveLength(1);
		const [g] = data.list.days;
		expect(g.date).toBe(soon);
		expect(g.rows.map((r: { title: string }) => r.title)).toEqual([
			'Holiday Market',
			'#1 Ana Ortiz'
		]);
		expect(g.rows[0]).toMatchObject({ sub: '9:00 AM–2:00 PM · Town Square', statusText: null });
		expect(g.rows[1]).toMatchObject({
			sub: '2:00 PM',
			statusText: 'New',
			balanceText: '$40.00 due'
		});
	});

	it('reads a paid order as Paid and an overpaid one as Overpaid', async () => {
		const pay = async (orderId: string, amountCents: number) =>
			await recordPayment(db, {
				orderId,
				kind: 'payment',
				amountCents,
				paymentTypeId: (await listPaymentTypes(db))[0].id,
				userId: null,
				now: Date.now()
			});
		const soon = addDays(today, 2);
		await pay((await order('Ana', soon)).id, 4000);
		await pay((await order('Lee', soon)).id, 5500);
		const rows = (await page()).list.days[0].rows;
		expect(rows.map((r: { balanceText: string }) => r.balanceText)).toEqual([
			'Paid',
			'Overpaid $15.00'
		]);
	});

	it('opens a tapped day in the list, with an empty place for a day with nothing on', async () => {
		const later = addDays(today, 9);
		await order('Ana', addDays(today, 3));
		await order('Lee', addDays(today, 20));
		const data = await page(`?view=month&day=${later}`);
		expect(data.view).toBe('list');
		expect(data.day).toBe(later);
		expect(data.list.days.map((g: { date: string }) => g.date)).toEqual([
			addDays(today, 3),
			later,
			addDays(today, 20)
		]);
		expect(data.list.days[1].rows).toEqual([]);
		const before = addDays(today, -5);
		const past = await page(`?day=${before}`);
		expect(past.list.past).toEqual([expect.objectContaining({ date: before, empty: true })]);
	});

	it('builds the month grid, defaulting to this month, with chips', async () => {
		const o = await order('Jane Doe', today);
		const data = await page('?view=month');
		expect(data.view).toBe('month');
		expect(data.month.month).toBe(today.slice(0, 7));
		expect(data.month.grid).toHaveLength(data.month.weeks * 7);
		const cell = data.month.grid.find((c: { date: string }) => c.date === today);
		expect(cell).toMatchObject({ today: true, out: false });
		expect(cell.chips).toEqual([
			expect.objectContaining({ title: `#${o.number} Jane Doe`, short: '#1 Jane', kind: 'order' })
		]);
		// A cancelled order never takes a live one's place among the day's chips.
		const gone = await order('Gone', today);
		await cancelOrder(db, gone.id, null, null, Date.now());
		await order('Late', today);
		const chips = (await page('?view=month')).month.grid
			.find((c: { date: string }) => c.date === today)
			.chips.map((c: { title: string; cancelled: boolean }) => [c.title, c.cancelled]);
		expect(chips).toEqual([
			['#1 Jane Doe', false],
			['#3 Late', false],
			['#2 Gone', true]
		]);
		const dec = await page('?view=month&month=2026-12');
		expect(dec.month).toMatchObject({
			title: 'December 2026',
			prev: '2026-11',
			next: '2027-01',
			weeks: 5
		});
		expect(dec.month.grid[0]).toMatchObject({ date: '2026-11-29', out: true, day: 29 });
		expect((await page('?view=month&month=2026-13')).month.month).toBe(today.slice(0, 7));
	});

	it('lists a tapped day older than the past list reaches', async () => {
		const old = addDays(today, -100);
		await createEvent(db, { name: 'Old fair', date: old });
		await order('Old order', old);
		// 60 newer past entries fill the capped past list.
		for (let i = 1; i <= 60; i++)
			await createEvent(db, { name: `E${i}`, date: addDays(today, -i) });
		expect((await page()).list.past.some((r: { date: string }) => r.date === old)).toBe(false);
		const data = await page(`?day=${old}`);
		const onDay = data.list.past.filter((r: { date: string }) => r.date === old);
		expect(onDay.map((r: { title: string; empty: boolean }) => [r.title, r.empty])).toEqual([
			['Old fair', false]
		]);
		// The open order that day is still in Overdue, flagged there.
		expect(
			data.list.overdue.map((r: { title: string; date: string }) => [r.title, r.date])
		).toEqual([['#1 Old order', old]]);
		// In date order, after the newer ones.
		const dates = data.list.past.map((r: { date: string }) => r.date);
		expect(dates).toEqual([...dates].sort().reverse());
	});
});

describe('calendar filter and event rows', () => {
	const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

	it('show=events hides orders in list and month; show=orders hides events', async () => {
		const soon = addDays(today, 2);
		await createEvent(db, { name: 'Market', date: soon });
		await order('Ana', soon);
		await order('Old', addDays(today, -3));
		await createEvent(db, { name: 'Old fair', date: addDays(today, -4) });
		expect((await page()).show).toBe('all');
		expect((await page('?show=bogus')).show).toBe('all');
		const only = async (q: string) => {
			const d = await page(q);
			const chips = d.month.grid.flatMap((c: { chips: { title: string }[] }) => c.chips);
			return {
				d,
				days: titles(d.list.days.flatMap((g: { rows: { title: string }[] }) => g.rows)),
				past: titles(d.list.past),
				overdue: titles(d.list.overdue),
				chips: titles(chips)
			};
		};
		const ev = await only(`?show=events&view=month&month=${soon.slice(0, 7)}`);
		expect(ev.d.show).toBe('events');
		expect(ev.days).toEqual(['Market']);
		expect(ev.overdue).toEqual([]);
		expect(ev.past).toEqual(['Old fair']);
		expect(ev.chips).not.toContain('#1 Ana');
		const or = await only(`?show=orders&view=month&month=${soon.slice(0, 7)}`);
		expect(or.days).toEqual(['#1 Ana']);
		expect(or.overdue).toEqual(['#2 Old']);
		expect(or.past).toEqual([]);
		expect(or.chips).not.toContain('Market');
		expect(or.chips).toContain('#1 Ana');
		expect((await page()).newEventHref).toBe('/events/new');
	});

	it('a filtered calendar sends its own URL as back on event rows and New event', async () => {
		const soon = addDays(today, 2);
		const ev = await createEvent(db, { name: 'Market', date: soon });
		const old = await createEvent(db, { name: 'Old fair', date: addDays(today, -4) });
		const all = await page();
		expect(all.list.days[0].rows[0].href).toBe(`/events/${ev.id}`);
		const q = '?show=events&view=list';
		const back = encodeURIComponent(`/calendar${q}`);
		const d = await page(q);
		expect(d.newEventHref).toBe(`/events/new?back=${back}`);
		expect(d.list.days[0].rows[0].href).toBe(`/events/${ev.id}?back=${back}`);
		expect(d.list.past[0].href).toBe(`/events/${old.id}?back=${back}`);
	});

	it('an empty filtered upcoming list says "No upcoming" when past ones are listed', async () => {
		expect((await page()).list.noneText).toBe('Nothing coming up.');
		expect((await page('?show=events')).list.noneText).toBe('No events');
		expect((await page('?show=orders')).list.noneText).toBe('No orders');
		await createEvent(db, { name: 'Old fair', date: addDays(today, -4) });
		const old = await order('Old', addDays(today, -40));
		await cancelOrder(db, old.id, null, null, Date.now());
		expect((await page('?show=events')).list.noneText).toBe('No upcoming events');
		expect((await page('?show=orders')).list.noneText).toBe('No upcoming orders');
	});

	it('offers past events to start a new one from, as /events/new does', async () => {
		await createEvent(db, { name: 'Holiday Fair', date: addDays(today, -3), location: 'Hall' });
		await createEvent(db, { name: 'Future Fair', date: addDays(today, 5) });
		const d = await page();
		expect(d.pastEvents.map((p: { values: { name: string } }) => p.values.name)).toEqual([
			'Holiday Fair'
		]);
		expect(d.pastEvents[0].values).toMatchObject({ location: 'Hall', date: '' });
	});

	it('a past event row shows its sales, equal to eventSummary', async () => {
		const ev = await createEvent(db, { name: 'Past fair', date: addDays(today, -2) });
		const p = await createProduct(db, {
			name: 'Cake',
			priceCents: 1000,
			taxable: false,
			forSale: true
		});
		const card = (await listPaymentTypes(db))[0].id;
		const sell = async (id: string, saleDiscount: unknown) =>
			await recordSale(db, {
				id,
				occurredAt: Date.now(),
				eventId: ev.id,
				paymentTypeId: card,
				saleDiscount: saleDiscount as never,
				lines: [{ kind: 'product', productId: p.id, qty: 2, discount: null }],
				userId: null
			});
		await sell('s1', null);
		await sell('s2', { kind: 'percent', bps: 1000 });
		await sell('s3', null);
		await voidSale(db, 's3', 'oops', Date.now());
		const want = (await eventSummary(db, ev.id))!.salesCents;
		expect(want).toBeGreaterThan(0);
		const row = (await page()).list.past.find((r: { title: string }) => r.title === 'Past fair');
		expect(row.rightText).toBe(formatMoney(want, 'USD', 'en-US'));
		expect(row.rightIsSales).toBe(true);
	});

	it('an upcoming event with a booth fee reads "Booth $35.00"', async () => {
		await createEvent(db, { name: 'Paid', date: addDays(today, 3), boothFeeCents: 3500 });
		await createEvent(db, { name: 'Free', date: addDays(today, 4) });
		const rows = (await page()).list.days.flatMap((g: { rows: unknown[] }) => g.rows);
		expect(rows[0]).toMatchObject({ rightText: 'Booth $35.00', rightIsSales: false });
		expect(rows[1].rightText).toBeNull();
	});

	it('/events redirects to /calendar?show=events with 308', async () => {
		try {
			await (eventsLoad as unknown as Fn)(testEvent({ db, url: '/events' }));
			expect.unreachable();
		} catch (e) {
			expect(isRedirect(e)).toBe(true);
			expect(e).toMatchObject({ status: 308, location: '/calendar?show=events' });
		}
	});
});
