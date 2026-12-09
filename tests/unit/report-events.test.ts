import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { sales, writeOffs } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { recordGiveaway, recordSale } from '../../src/lib/core/selling/sales';
import { recordLeftovers } from '../../src/lib/core/selling/leftovers';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { archiveEvent, createEvent, recordBoothFee } from '../../src/lib/core/events/events';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { eventSalesByIds, eventsInRange, eventSummary } from '../../src/lib/core/reports/events';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { addSupply, listSupplies, setCameBack } from '../../src/lib/core/events/supplies';
import { memoryFiles } from './helpers/memory-files';
import { testEvent } from './helpers/event';
import { openDb, type AppDb } from '../../src/lib/server/db';

let db: AppDb;
let dir: string;
let card: string;

vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

beforeEach(async () => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'ev-'));
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

async function setup(opts: { boothFee?: boolean; recordFee?: boolean } = {}) {
	const ev = await createEvent(db, {
		name: 'Market',
		date: '2026-11-25',
		boothFeeCents: opts.boothFee === false ? null : 4000
	});
	const p = await createProduct(db, {
		name: 'Cake',
		priceCents: 10000,
		taxable: false,
		forSale: true
	});
	const sale = await recordSale(db, {
		id: crypto.randomUUID(),
		// A day after the event: tagged rows count whatever their date.
		occurredAt: NOON('2026-11-26'),
		eventId: ev.id,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
		userId: null
	});
	await db.update(sales).set({ costCents: 3500 }).where(eq(sales.id, sale.id)).run();
	const [g] = await recordGiveaway(db, {
		id: 'g1',
		occurredAt: NOON('2026-11-25'),
		eventId: ev.id,
		lines: [{ productId: p.id, qty: 1 }],
		userId: null
	});
	await db.update(writeOffs).set({ costCents: 300 }).where(eq(writeOffs.id, g)).run();
	await recordLeftovers(db, {
		id: 'l1',
		eventId: ev.id,
		occurredAt: NOON('2026-11-25'),
		userId: null,
		entries: [{ productId: p.id, qty: 1, outcome: 'tossed', reason: 'Stale' }]
	});
	await db.update(writeOffs).set({ costCents: 200 }).where(eq(writeOffs.kind, 'tossed')).run();
	if (opts.recordFee !== false && opts.boothFee !== false)
		await recordBoothFee(db, memoryFiles(), ev.id, null, NOON('2026-11-24'));
	await recordExpense(
		db,
		memoryFiles(),
		{
			spentOn: '2026-11-27',
			amountCents: 500,
			categoryId: await cat('Ingredients'),
			payee: 'Shop',
			lines: [],
			userId: null,
			eventId: ev.id
		},
		{ timeZone: 'UTC', now: NOON('2026-11-28') }
	);
	return ev;
}

/** 100 napkins at 2 cents taken to the event, a quarter of them back: 75 used, $1.50. */
async function napkinsUsed(eventId: string) {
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
		occurredAt: NOON('2026-11-20'),
		userId: null
	});
	await addSupply(
		db,
		eventId,
		{ itemId: napkins, containers: 1, qtyEach: 100, unit: 'each' },
		{ today: '2026-11-25', userId: null, now: NOON('2026-11-25') }
	);
	await setCameBack(
		db,
		(await listSupplies(db, eventId))[0].id,
		[1],
		null,
		NOON('2026-11-25') + 1000
	);
}

describe('supplies used', () => {
	it("supplies used lower the event's profit", async () => {
		const ev = await setup();
		const before = (await eventSummary(db, ev.id))!.profitCents;
		await napkinsUsed(ev.id);
		const s = (await eventSummary(db, ev.id))!;
		expect(s.suppliesCostCents).toBe(150);
		expect(s.profitCents).toBe(before - 150);
	});

	it('supplies are not counted as waste', async () => {
		const ev = await setup();
		await napkinsUsed(ev.id);
		const s = (await eventSummary(db, ev.id))!;
		expect(s.giveawayCostCents).toBe(300);
		expect(s.tossedCostCents).toBe(200);
	});

	it('an event with no supplies has none used', async () => {
		const ev = await setup();
		expect((await eventSummary(db, ev.id))!.suppliesCostCents).toBe(0);
	});
});

describe('eventSummary', () => {
	it('event profit subtracts cost, giveaways, waste and tagged expenses', async () => {
		const ev = await setup();
		const s = (await eventSummary(db, ev.id))!;
		expect(s).toMatchObject({
			name: 'Market',
			date: '2026-11-25',
			salesCents: 10000,
			cogsCents: 3500,
			giveawayCostCents: 300,
			tossedCostCents: 200,
			otherExpensesCents: 500
		});
		expect(s.boothFee).toMatchObject({ recorded: true, cents: 4000 });
		expect(s.profitCents).toBe(10000 - 3500 - 300 - 200 - 4000 - 500);
	});

	it('an unrecorded booth fee is shown, not subtracted', async () => {
		const ev = await setup({ recordFee: false });
		const s = (await eventSummary(db, ev.id))!;
		expect(s.boothFee).toEqual({ recorded: false, cents: 4000 });
		expect(s.profitCents).toBe(10000 - 3500 - 300 - 200 - 500);
	});

	it('includes tagged rows dated outside the event day', async () => {
		const ev = await setup();
		const s = (await eventSummary(db, ev.id))!;
		expect(s.salesCents).toBe(10000); // sold the day after
		expect(s.otherExpensesCents).toBe(500); // spent two days after
	});

	it('an event with no booth fee has none to show', async () => {
		const ev = await setup({ boothFee: false });
		expect((await eventSummary(db, ev.id))!.boothFee).toEqual({ recorded: false, cents: null });
	});

	it('returns null for an unknown event', async () => {
		expect(await eventSummary(db, 'nope')).toBeNull();
	});
});

describe('eventsInRange', () => {
	it('returns events by date in range and skips archived ones', async () => {
		const a = await createEvent(db, { name: 'B', date: '2026-11-26' });
		await createEvent(db, { name: 'A', date: '2026-11-24' });
		await createEvent(db, { name: 'Out', date: '2026-12-10' });
		const gone = await createEvent(db, { name: 'Gone', date: '2026-11-25' });
		await archiveEvent(db, gone.id);
		const r = await eventsInRange(db, { from: '2026-11-23', to: '2026-11-29' });
		expect(r.map((e) => e.name)).toEqual(['A', 'B']);
		expect(r[1].eventId).toBe(a.id);
	});
});

describe('event page load', () => {
	it('returns the summary', async () => {
		const ev = await setup();
		const { load } = await import('../../src/routes/(app)/events/[id]/page.backend');
		const r = (await (load as any)(
			testEvent({ db, url: `/events/${ev.id}`, params: { id: ev.id } })
		)) as any;
		expect(r.howItWent.profitText).toBe('$15.00');
		expect(r.howItWent.boothFee).toMatchObject({ recorded: true });
	});
});

describe('eventSalesByIds', () => {
	it('equals eventSummary for several events, with a void and a discount', async () => {
		const a = await setup();
		const b = await createEvent(db, { name: 'Other', date: '2026-11-26' });
		const none = await createEvent(db, { name: 'Empty', date: '2026-11-27' });
		const p = await createProduct(db, {
			name: 'Pie',
			priceCents: 700,
			taxable: false,
			forSale: true
		});
		const sell = async (id: string, eventId: string) =>
			await recordSale(db, {
				id,
				occurredAt: NOON('2026-11-26'),
				eventId,
				paymentTypeId: card,
				saleDiscount: { kind: 'percent', bps: 1000 },
				lines: [{ kind: 'product', productId: p.id, qty: 3, discount: null }],
				userId: null
			});
		await sell('x1', b.id);
		await sell('x2', b.id);
		await sell('x3', a.id);
		await db.update(sales).set({ voidedAt: 1 }).where(eq(sales.id, 'x2')).run();
		const ids = [a.id, b.id, none.id];
		const got = await eventSalesByIds(db, ids);
		for (const id of ids) expect(got.get(id)).toBe((await eventSummary(db, id))!.salesCents);
		expect(got.get(none.id)).toBe(0);
		expect((await eventSalesByIds(db, [])).size).toBe(0);
	});
});
