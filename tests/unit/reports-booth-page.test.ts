import type { CoreDb } from '../../src/lib/core/db/types';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createEvent } from '../../src/lib/core/events/events';
import { channelSummary } from '../../src/lib/core/reports/channels';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/(app)/reports/sales/booth/+page.server';
import { tillFigures } from '../../src/lib/core/selling/till';
import { openTestDb } from './helpers/db';

type Row = { label: string; href: string; amountText: string };
type Data = {
	backHref: string;
	csvHref: string;
	prevHref: string;
	nextHref: string;
	extra: string;
	tiles: { label: string; value: string; sub: string | null }[];
	summaryLine: string;
	hours: { label: string; readout: string; salesCents: number }[];
	payments: Row[];
	events: Row[];
	days: {
		heading: string;
		summary: string;
		sales: { id: string; href: string; voided: boolean; items: string }[];
	}[];
	emptyText: string | null;
	truncatedText: string | null;
	clears: { label: string; href: string }[];
};

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const run = async (query: string) =>
	(await (load as unknown as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost/reports/sales/booth${query}`)
	})) as Data;

let card: string;
let cash: string;
let cookie: string;
beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	const types = await listPaymentTypes(db);
	card = types.find((t) => t.label === 'Card')!.id;
	cash = types.find((t) => t.label === 'Cash')!.id;
	cookie = (
		await createProduct(db, {
			name: 'Cookie',
			priceCents: 1000,
			taxable: true,
			forSale: true
		})
	).id;
});

const sell = async (
	day: string,
	opts: { eventId?: string | null; pay?: string; hour?: number } = {}
) =>
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: NOON(day) + ((opts.hour ?? 12) - 12) * 3_600_000,
		eventId: opts.eventId ?? null,
		paymentTypeId: opts.pay ?? card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: cookie, qty: 1, discount: null }],
		userId: null
	});

const Q = '?p=month&d=2026-11-01';

it('a one-day booth report shows the no-event till and takes a correction', async () => {
	const day = '2026-11-20';
	const tillOf = async (q: string) =>
		(await run(q)) as unknown as { till: { title: string; day: string; lines: unknown[] } | null };
	expect((await tillOf(`?p=day&d=${day}`)).till).toMatchObject({ title: 'Till (no event)', day });
	expect((await tillOf(`?p=week&d=${day}`)).till).toBeNull();
	const fd = new FormData();
	fd.set('day', day);
	fd.set('start', '50');
	fd.set('counted', '');
	const res = await (actions.till as unknown as (e: unknown) => unknown)({
		request: new Request('http://localhost/reports/sales/booth', { method: 'POST', body: fd }),
		locals: {}
	});
	expect(res).toEqual({ tillSaved: true });
	expect((await tillFigures(db, null, day)).startCents).toBe(5000);
});

it('the tiles equal the channel summary figures', async () => {
	await sell('2026-11-10');
	await sell('2026-11-11', { pay: cash });
	const b = (await channelSummary(db, { from: '2026-11-01', to: '2026-11-30' })).booth;
	const data = await run(Q);
	expect(data.tiles.map((t) => t.label)).toEqual([
		'Booth sales',
		'Number of sales',
		'Average sale'
	]);
	expect(data.tiles[0].value).toBe('$' + (b.salesCents / 100).toFixed(2));
	expect(data.tiles[1].value).toBe(String(b.count));
	expect(data.tiles[2].value).toBe('$10.00');
	expect(data.summaryLine).toBe('2 sales · avg $10.00');
});

it('a payment filter narrows the list but not the tiles, and the period links keep it', async () => {
	await sell('2026-11-10');
	await sell('2026-11-11', { pay: cash });
	const all = await run(Q);
	const data = await run(`${Q}&pay=Cash`);
	expect(data.days).toHaveLength(1);
	expect(data.tiles).toEqual(all.tiles);
	expect(data.prevHref).toBe('/reports/sales/booth?p=month&d=2026-10-01&pay=Cash');
	expect(data.nextHref).toBe('/reports/sales/booth?p=month&d=2026-12-01&pay=Cash');
	expect(data.extra).toBe('pay=Cash');
	expect(data.clears).toEqual([
		{ label: 'Cash', href: '/reports/sales/booth?p=month&d=2026-11-01' }
	]);
});

it('sale links carry the filters too', async () => {
	const s = await sell('2026-11-11', { pay: cash });
	const day = (await run(`${Q}&pay=Cash&event=none`)).days[0];
	expect(day.sales.find((x) => x.id === s.id)!.href).toBe(
		`/reports/sales/booth/${s.id}?p=month&d=2026-11-01&pay=Cash&event=none`
	);
});

it('by-event rows group by name with ×N and put No event last', async () => {
	const a = await createEvent(db, { name: 'Farmers Market', date: '2026-11-03' });
	const b = await createEvent(db, { name: 'Farmers Market', date: '2026-11-10' });
	const h = await createEvent(db, { name: 'Holiday Fair', date: '2026-11-12' });
	await sell('2026-11-01');
	await sell('2026-11-03', { eventId: a.id });
	await sell('2026-11-10', { eventId: b.id });
	await sell('2026-11-12', { eventId: h.id });
	const rows = (await run(Q)).events;
	expect(rows.map((r) => r.label)).toEqual(['Farmers Market ×2', 'Holiday Fair', 'No event']);
	expect(rows[0].href).toBe('/reports/events?p=month&d=2026-11-01');
	expect(rows[1].href).toBe(`/events/${h.id}`);
});

it('rows link to the sale with the period, and voided ones are marked', async () => {
	const s = await sell('2026-11-10');
	const v = await sell('2026-11-10');
	await voidSale(db, v.id, 'oops', NOON('2026-11-10'));
	const day = (await run(Q)).days[0];
	expect(day.heading).toBe('Tue Nov 10 · No event');
	expect(day.summary).toBe('1 sale · $10.00');
	expect(day.sales.find((x) => x.id === s.id)!.href).toBe(
		`/reports/sales/booth/${s.id}?p=month&d=2026-11-01`
	);
	expect(day.sales.find((x) => x.id === v.id)!.voided).toBe(true);
});

it('hour bars read "10 AM: $X · N sales"', async () => {
	await sell('2026-11-10', { hour: 10 });
	await sell('2026-11-10', { hour: 10 });
	await sell('2026-11-10', { hour: 13 });
	const hours = (await run(Q)).hours;
	expect(hours.map((h) => h.label)).toEqual(['10a', '11a', '12p', '1p']);
	expect(hours[0].readout).toBe('10 AM: $20.00 · 2 sales');
	expect(hours[3].readout).toBe('1 PM: $10.00 · 1 sale');
});

it('empty states', async () => {
	expect((await run(Q)).emptyText).toBe('No booth sales in this period');
	expect((await run(`${Q}&q=zzz`)).emptyText).toBe('No sales match');
	await sell('2026-11-10');
	expect((await run(Q)).emptyText).toBeNull();
});

it('says when the list is cut at 500', async () => {
	expect((await run(Q)).truncatedText).toBeNull();
	for (let i = 0; i < 501; i++) await sell('2026-11-10');
	const data = await run(Q);
	expect(data.truncatedText).toBe('Showing the newest 500. Narrow the period to see more.');
});

it('back and CSV links carry the period', async () => {
	const data = await run(Q);
	expect(data.backHref).toBe('/reports/sales?p=month&d=2026-11-01');
	expect(data.csvHref).toBe('/reports/export/sales?p=month&d=2026-11-01');
});
