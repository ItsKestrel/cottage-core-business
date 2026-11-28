import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { archiveEvent, createEvent } from '../../src/lib/server/events/events';
import { createOrder, type OrderInput } from '../../src/lib/server/orders/orders';
import { cancelOrder, recordPayment } from '../../src/lib/server/orders/payments';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { calendarEntries, monthEntries } from '../../src/lib/server/calendar';
import { monthGrid, monthTitle, shiftMonth } from '../../src/lib/month-grid';

const TODAY = '2026-11-27';
const NOW = Date.UTC(2026, 10, 27, 12);
let db: AppDb;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'Bakes', currency: 'USD', timezone: 'UTC' });
});

const order = (name: string, dueDate: string, over: Partial<OrderInput> = {}) =>
	createOrder(
		db,
		{
			customer: { name },
			dueDate,
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [
				{
					kind: 'custom',
					description: 'Cake',
					qty: 1,
					priceCents: 4000,
					recipeId: null,
					taxable: false,
					discount: null
				}
			],
			...over
		},
		null,
		NOW
	);

describe('calendarEntries', () => {
	it('lists an order due today before an event tomorrow, both upcoming', () => {
		const ev = createEvent(db, { name: 'Holiday Market', date: '2026-11-28', location: 'Square' });
		const o = order('Jane Doe', TODAY, { dueTime: '14:00' });
		const { upcoming, past } = calendarEntries(db, TODAY);
		expect(past).toEqual([]);
		expect(upcoming.map((e) => e.title)).toEqual([`#${o.number} Jane Doe`, 'Holiday Market']);
		expect(upcoming[0]).toMatchObject({
			kind: 'order',
			id: o.id,
			date: TODAY,
			time: '14:00',
			status: 'new',
			balanceCents: 4000,
			overdue: false,
			href: `/orders/${o.id}`
		});
		expect(upcoming[1]).toMatchObject({
			kind: 'event',
			id: ev.id,
			date: '2026-11-28',
			time: null,
			location: 'Square',
			href: `/events/${ev.id}`
		});
	});

	it('puts no time first within a day, then by time', () => {
		createEvent(db, { name: 'Late fair', date: '2026-12-01', startTime: '16:00' });
		order('Early', '2026-12-01', { dueTime: '09:00' });
		order('Whenever', '2026-12-01');
		expect(calendarEntries(db, TODAY).upcoming.map((e) => e.time)).toEqual([
			null,
			'09:00',
			'16:00'
		]);
	});

	it('keeps an overdue open order upcoming, at the top, flagged', () => {
		createEvent(db, { name: 'Today fair', date: TODAY });
		const o = order('Sam', '2026-11-26');
		const { upcoming, past } = calendarEntries(db, TODAY);
		expect(upcoming[0]).toMatchObject({ id: o.id, overdue: true, status: 'new' });
		expect(upcoming[1].title).toBe('Today fair');
		expect(past).toEqual([]);
	});

	it('puts a picked-up order from yesterday under past', () => {
		const o = order('Kim', '2026-11-26');
		pickUpOrder(db, o.id, null, NOW);
		const { upcoming, past } = calendarEntries(db, TODAY);
		expect(upcoming).toEqual([]);
		expect(past).toHaveLength(1);
		expect(past[0]).toMatchObject({ id: o.id, status: 'picked_up', overdue: false });
	});

	it('lists a cancelled order under past as Cancelled', () => {
		const o = order('Gone', '2026-12-05');
		cancelOrder(db, o.id, null, null, NOW);
		const { upcoming, past } = calendarEntries(db, TODAY);
		expect(upcoming).toEqual([]);
		expect(past[0]).toMatchObject({ id: o.id, status: 'cancelled' });
	});

	it('leaves archived events out', () => {
		const ev = createEvent(db, { name: 'Gone fair', date: '2026-12-01' });
		archiveEvent(db, ev.id);
		createEvent(db, { name: 'Kept fair', date: '2026-11-20' });
		archiveEvent(db, createEvent(db, { name: 'Old gone', date: '2026-11-20' }).id);
		const { upcoming, past } = calendarEntries(db, TODAY);
		expect(upcoming).toEqual([]);
		expect(past.map((e) => e.title)).toEqual(['Kept fair']);
	});

	it('lists past newest first, at most 60', () => {
		createEvent(db, { name: 'Oldest', date: '2026-09-01' });
		createEvent(db, { name: 'Newest', date: '2026-11-25' });
		createEvent(db, { name: 'Middle', date: '2026-10-15' });
		expect(calendarEntries(db, TODAY).past.map((e) => e.title)).toEqual([
			'Newest',
			'Middle',
			'Oldest'
		]);
		for (let i = 0; i < 70; i++) createEvent(db, { name: `E${i}`, date: '2026-08-01' });
		expect(calendarEntries(db, TODAY).past).toHaveLength(60);
	});

	it('takes payments off the balance', () => {
		const o = order('Ana', '2026-12-06');
		const cash = listPaymentTypes(db)[0].id;
		recordPayment(db, {
			orderId: o.id,
			kind: 'deposit',
			amountCents: 1500,
			paymentTypeId: cash,
			userId: null,
			now: NOW
		});
		expect(calendarEntries(db, TODAY).upcoming[0]).toMatchObject({ balanceCents: 2500 });
	});
});

describe('monthEntries', () => {
	it('covers the whole grid and groups entries by day', () => {
		createEvent(db, { name: 'Small Biz', date: '2026-11-29' });
		createEvent(db, { name: 'Holiday Market', date: '2026-12-06', startTime: '09:00' });
		const o = order('Ana Ortiz', '2026-12-06', { dueTime: '14:00' });
		createEvent(db, { name: 'Next year', date: '2027-01-02' });
		createEvent(db, { name: 'Too late', date: '2027-01-03' });
		const m = monthEntries(db, '2026-12', TODAY);
		// The first row starts on Sunday Nov 29; the last ends on Saturday Jan 2.
		expect(m.has('2026-11-29')).toBe(true);
		expect(m.has('2026-11-30')).toBe(true);
		expect(m.has('2026-11-28')).toBe(false);
		expect(m.size).toBe(35);
		expect(m.get('2026-11-29')!.map((e) => e.title)).toEqual(['Small Biz']);
		expect(m.get('2026-11-30')).toEqual([]);
		expect(m.get('2026-12-06')!.map((e) => e.title)).toEqual([
			'Holiday Market',
			`#${o.number} Ana Ortiz`
		]);
		expect(m.get('2027-01-02')!.map((e) => e.title)).toEqual(['Next year']);
		expect(m.has('2027-01-03')).toBe(false);
	});

	it('marks overdue orders', () => {
		order('Sam', '2026-11-26');
		expect(monthEntries(db, '2026-11', TODAY).get('2026-11-26')![0]).toMatchObject({
			overdue: true
		});
	});
});

describe('month grid', () => {
	it('runs from the Sunday before the 1st to the Saturday after the last day', () => {
		const dec = monthGrid('2026-12');
		expect(dec[0]).toBe('2026-11-29');
		expect(dec.at(-1)).toBe('2027-01-02');
		expect(dec).toHaveLength(35);
		// Feb 2026 starts on a Sunday and has exactly 4 weeks.
		expect(monthGrid('2026-02')).toHaveLength(28);
		expect(monthGrid('2026-02')[0]).toBe('2026-02-01');
		// Aug 2026 needs six rows.
		expect(monthGrid('2026-08')).toHaveLength(42);
	});

	it('moves by months across a year and names them', () => {
		expect(shiftMonth('2026-12', 1)).toBe('2027-01');
		expect(shiftMonth('2026-01', -1)).toBe('2025-12');
		expect(monthTitle('2026-12')).toBe('December 2026');
	});
});
