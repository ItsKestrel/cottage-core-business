import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createEvent } from '../../src/lib/core/events/events';
import { boothList, boothTrends } from '../../src/lib/core/reports/booth';
import { openTestDb } from './helpers/db';

const at = (iso: string) => new Date(iso).getTime();
const NOON = (d: string) => at(`${d}T12:00:00Z`);

let db: CoreDb;
let card: string;
let cash: string;
let cookie: string;
let brownie: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	const types = await listPaymentTypes(db);
	card = types.find((t) => t.label === 'Card')!.id;
	cash = types.find((t) => t.label === 'Cash')!.id;
	cookie = (
		await createProduct(db, {
			name: 'Choc. chip cookie',
			priceCents: 300,
			taxable: true,
			forSale: true
		})
	).id;
	brownie = (
		await createProduct(db, {
			name: 'Brownie',
			priceCents: 400,
			taxable: true,
			forSale: true
		})
	).id;
});

const sell = async (
	occurredAt: number,
	opts: { eventId?: string | null; payment?: string; lines?: [string, number][] } = {}
) =>
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt,
		eventId: opts.eventId ?? null,
		paymentTypeId: opts.payment ?? card,
		saleDiscount: null,
		lines: (opts.lines ?? [[cookie, 1]]).map(([productId, qty]) => ({
			kind: 'product' as const,
			productId,
			qty,
			discount: null
		})),
		userId: null
	});

const week = { from: '2026-11-23', to: '2026-11-29' };

it('booth trends use the business time zone', async () => {
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'America/Chicago' });
	await sell(at('2026-11-28T05:30:00Z'));
	const t = await boothTrends(db, week);
	expect(t.byHour).toContainEqual({ hour: 23, salesCents: 300, count: 1 });
	const l = await boothList(db, week, {});
	expect(l.days.map((d) => d.ymd)).toEqual(['2026-11-27']);
	expect(l.days[0].sales[0].time).toBe('11:30 PM');
});

it('byHour runs from the first to the last hour with a sale', async () => {
	await sell(at('2026-11-25T09:15:00Z'));
	await sell(at('2026-11-25T12:15:00Z'), { lines: [[brownie, 2]] });
	await sell(at('2026-11-26T12:45:00Z'));
	expect((await boothTrends(db, week)).byHour).toEqual([
		{ hour: 9, salesCents: 300, count: 1 },
		{ hour: 10, salesCents: 0, count: 0 },
		{ hour: 11, salesCents: 0, count: 0 },
		{ hour: 12, salesCents: 1100, count: 2 }
	]);
});

it('byPayment is largest first', async () => {
	await sell(NOON('2026-11-25'));
	await sell(NOON('2026-11-25'), { payment: cash, lines: [[brownie, 1]] });
	expect((await boothTrends(db, week)).byPayment).toEqual([
		{ label: 'Cash', salesCents: 400, count: 1 },
		{ label: 'Card', salesCents: 300, count: 1 }
	]);
});

it('byEvent groups by name and puts No event last', async () => {
	const a = await createEvent(db, { name: 'Farmers Market', date: '2026-11-24' });
	const b = await createEvent(db, { name: 'Farmers Market', date: '2026-11-28' });
	const h = await createEvent(db, { name: 'Holiday Fair', date: '2026-11-26' });
	await sell(NOON('2026-11-24'), { eventId: a.id });
	await sell(NOON('2026-11-28'), { eventId: b.id });
	await sell(NOON('2026-11-26'), { eventId: h.id });
	await sell(NOON('2026-11-25'), { lines: [[brownie, 5]] });
	const e = (await boothTrends(db, week)).byEvent;
	expect(e[0]).toMatchObject({ name: 'Farmers Market', dates: 2, salesCents: 600 });
	expect(new Set(e[0].eventIds)).toEqual(new Set([a.id, b.id]));
	expect(e[1]).toMatchObject({ name: 'Holiday Fair', eventIds: [h.id], dates: 1 });
	expect(e[e.length - 1]).toMatchObject({ name: 'No event', eventIds: [], salesCents: 2000 });
});

it('boothList filters but keeps the options', async () => {
	const ev = await createEvent(db, { name: 'Market', date: '2026-11-25' });
	await sell(NOON('2026-11-25'), {
		eventId: ev.id,
		lines: [
			[cookie, 2],
			[brownie, 1]
		]
	});
	await sell(NOON('2026-11-26'), { payment: cash });
	const all = await boothList(db, week, {});
	expect(all.days[1].sales[0].items).toBe('2 Choc. chip cookie, 1 Brownie');
	expect(all.days[1].eventNames).toEqual(['Market']);

	const cashOnly = await boothList(db, week, { pay: 'Cash' });
	expect(cashOnly.days.flatMap((d) => d.sales.map((s) => s.paymentLabel))).toEqual(['Cash']);
	expect(cashOnly.payments).toEqual(['Card', 'Cash']);
	expect(cashOnly.events).toEqual([{ id: ev.id, name: 'Market' }]);

	const noEvent = await boothList(db, week, { event: 'none' });
	expect(noEvent.days.flatMap((d) => d.sales.map((s) => s.eventId))).toEqual([null]);
	const atEvent = await boothList(db, week, { event: ev.id });
	expect(atEvent.days.flatMap((d) => d.sales.map((s) => s.eventId))).toEqual([ev.id]);

	const brown = await boothList(db, week, { q: 'BROWN' });
	expect(brown.days.map((d) => d.ymd)).toEqual(['2026-11-25']);
});

it('boothList ignores LIKE wildcards', async () => {
	await sell(NOON('2026-11-25'));
	expect((await boothList(db, week, { q: '%' })).days).toEqual([]);
	expect((await boothList(db, week, { q: '_' })).days).toEqual([]);
	expect((await boothList(db, week, { q: '\\' })).days).toEqual([]);
	expect((await boothList(db, week, { pay: 'Bitcoin' })).days).toEqual([]);
	expect((await boothList(db, week, { event: 'no-such-event' })).days).toEqual([]);
});

it('voided sales are listed but not counted', async () => {
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 700
	});
	const live = await sell(NOON('2026-11-25'));
	const gone = await sell(NOON('2026-11-25') + 60_000);
	await voidSale(db, gone.id, 'Mistake', NOON('2026-11-25'));
	const [day] = (await boothList(db, week, {})).days;
	expect(day.count).toBe(1);
	expect(day.takenCents).toBe(live.totalCents);
	expect(live.totalCents).toBe(321);
	expect(day.sales.map((s) => [s.id, s.voided])).toEqual([
		[gone.id, true],
		[live.id, false]
	]);
	expect((await boothTrends(db, week)).byPayment).toEqual([
		{ label: 'Card', salesCents: 300, count: 1 }
	]);
});

it('limit truncates newest first', async () => {
	const a = await sell(NOON('2026-11-24'));
	const b = await sell(NOON('2026-11-25'));
	const c = await sell(NOON('2026-11-26'));
	const l = await boothList(db, week, {}, 2);
	expect(l.truncated).toBe(true);
	expect(l.days.flatMap((d) => d.sales.map((s) => s.id))).toEqual([c.id, b.id]);
	expect(a.id).toBeTruthy();
	expect((await boothList(db, week, {}, 3)).truncated).toBe(false);
});
