import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { sales, writeOffs } from '../../src/lib/server/db/schema';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { recordGiveaway, recordSale } from '../../src/lib/server/selling/sales';
import { recordLeftovers } from '../../src/lib/server/selling/leftovers';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { archiveEvent, createEvent, recordBoothFee } from '../../src/lib/server/events/events';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense } from '../../src/lib/server/expenses/expenses';
import { eventSalesByIds, eventsInRange, eventSummary } from '../../src/lib/server/reports/events';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { addSupply, listSupplies, setCameBack } from '../../src/lib/server/events/supplies';

let db: AppDb;
let dir: string;
let card: string;

vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));
vi.mock('../../src/lib/server/expenses/receipts', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/expenses/receipts')>()),
	receiptsDir: () => dir
}));

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'ev-'));
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cat = (name: string) =>
	listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!.id;

function setup(opts: { boothFee?: boolean; recordFee?: boolean } = {}) {
	const ev = createEvent(db, {
		name: 'Market',
		date: '2026-11-25',
		boothFeeCents: opts.boothFee === false ? null : 4000
	});
	const p = createProduct(db, { name: 'Cake', priceCents: 10000, taxable: false, forSale: true });
	const sale = recordSale(db, {
		id: crypto.randomUUID(),
		// A day after the event: tagged rows count whatever their date.
		occurredAt: NOON('2026-11-26'),
		eventId: ev.id,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
		userId: null
	});
	db.update(sales).set({ costCents: 3500 }).where(eq(sales.id, sale.id)).run();
	const [g] = recordGiveaway(db, {
		id: 'g1',
		occurredAt: NOON('2026-11-25'),
		eventId: ev.id,
		lines: [{ productId: p.id, qty: 1 }],
		userId: null
	});
	db.update(writeOffs).set({ costCents: 300 }).where(eq(writeOffs.id, g)).run();
	recordLeftovers(db, {
		id: 'l1',
		eventId: ev.id,
		occurredAt: NOON('2026-11-25'),
		userId: null,
		entries: [{ productId: p.id, qty: 1, outcome: 'tossed', reason: 'Stale' }]
	});
	db.update(writeOffs).set({ costCents: 200 }).where(eq(writeOffs.kind, 'tossed')).run();
	if (opts.recordFee !== false && opts.boothFee !== false)
		recordBoothFee(db, ev.id, null, NOON('2026-11-24'));
	recordExpense(
		db,
		{
			spentOn: '2026-11-27',
			amountCents: 500,
			categoryId: cat('Ingredients'),
			payee: 'Shop',
			lines: [],
			userId: null,
			eventId: ev.id
		},
		{ timeZone: 'UTC', now: NOON('2026-11-28'), receiptsDir: dir }
	);
	return ev;
}

/** 100 napkins at 2 cents taken to the event, a quarter of them back: 75 used, $1.50. */
function napkinsUsed(eventId: string) {
	const napkins = createItem(db, {
		name: 'Napkins',
		kind: 'supply',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	recordOpening(db, {
		itemId: napkins,
		qtyBase: 100,
		unitCostCents: 2,
		occurredAt: NOON('2026-11-20'),
		userId: null
	});
	addSupply(
		db,
		eventId,
		{ itemId: napkins, containers: 1, qtyEach: 100, unit: 'each' },
		{ today: '2026-11-25', userId: null, now: NOON('2026-11-25') }
	);
	setCameBack(db, listSupplies(db, eventId)[0].id, [1], null, NOON('2026-11-25') + 1000);
}

describe('supplies used', () => {
	it("supplies used lower the event's profit", () => {
		const ev = setup();
		const before = eventSummary(db, ev.id)!.profitCents;
		napkinsUsed(ev.id);
		const s = eventSummary(db, ev.id)!;
		expect(s.suppliesCostCents).toBe(150);
		expect(s.profitCents).toBe(before - 150);
	});

	it('supplies are not counted as waste', () => {
		const ev = setup();
		napkinsUsed(ev.id);
		const s = eventSummary(db, ev.id)!;
		expect(s.giveawayCostCents).toBe(300);
		expect(s.tossedCostCents).toBe(200);
	});

	it('an event with no supplies has none used', () => {
		const ev = setup();
		expect(eventSummary(db, ev.id)!.suppliesCostCents).toBe(0);
	});
});

describe('eventSummary', () => {
	it('event profit subtracts cost, giveaways, waste and tagged expenses', () => {
		const ev = setup();
		const s = eventSummary(db, ev.id)!;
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

	it('an unrecorded booth fee is shown, not subtracted', () => {
		const ev = setup({ recordFee: false });
		const s = eventSummary(db, ev.id)!;
		expect(s.boothFee).toEqual({ recorded: false, cents: 4000 });
		expect(s.profitCents).toBe(10000 - 3500 - 300 - 200 - 500);
	});

	it('includes tagged rows dated outside the event day', () => {
		const ev = setup();
		const s = eventSummary(db, ev.id)!;
		expect(s.salesCents).toBe(10000); // sold the day after
		expect(s.otherExpensesCents).toBe(500); // spent two days after
	});

	it('an event with no booth fee has none to show', () => {
		const ev = setup({ boothFee: false });
		expect(eventSummary(db, ev.id)!.boothFee).toEqual({ recorded: false, cents: null });
	});

	it('returns null for an unknown event', () => {
		expect(eventSummary(db, 'nope')).toBeNull();
	});
});

describe('eventsInRange', () => {
	it('returns events by date in range and skips archived ones', () => {
		const a = createEvent(db, { name: 'B', date: '2026-11-26' });
		createEvent(db, { name: 'A', date: '2026-11-24' });
		createEvent(db, { name: 'Out', date: '2026-12-10' });
		const gone = createEvent(db, { name: 'Gone', date: '2026-11-25' });
		archiveEvent(db, gone.id);
		const r = eventsInRange(db, { from: '2026-11-23', to: '2026-11-29' });
		expect(r.map((e) => e.name)).toEqual(['A', 'B']);
		expect(r[1].eventId).toBe(a.id);
	});
});

describe('event page load', () => {
	it('returns the summary', async () => {
		const ev = setup();
		const { load } = await import('../../src/routes/(app)/events/[id]/+page.server');
		const r = (await (load as any)({
			params: { id: ev.id },
			url: new URL(`http://localhost/events/${ev.id}`)
		})) as any;
		expect(r.howItWent.profitText).toBe('$15.00');
		expect(r.howItWent.boothFee).toMatchObject({ recorded: true });
	});
});

describe('eventSalesByIds', () => {
	it('equals eventSummary for several events, with a void and a discount', () => {
		const a = setup();
		const b = createEvent(db, { name: 'Other', date: '2026-11-26' });
		const none = createEvent(db, { name: 'Empty', date: '2026-11-27' });
		const p = createProduct(db, { name: 'Pie', priceCents: 700, taxable: false, forSale: true });
		const sell = (id: string, eventId: string) =>
			recordSale(db, {
				id,
				occurredAt: NOON('2026-11-26'),
				eventId,
				paymentTypeId: card,
				saleDiscount: { kind: 'percent', bps: 1000 },
				lines: [{ kind: 'product', productId: p.id, qty: 3, discount: null }],
				userId: null
			});
		sell('x1', b.id);
		sell('x2', b.id);
		sell('x3', a.id);
		db.update(sales).set({ voidedAt: 1 }).where(eq(sales.id, 'x2')).run();
		const ids = [a.id, b.id, none.id];
		const got = eventSalesByIds(db, ids);
		for (const id of ids) expect(got.get(id)).toBe(eventSummary(db, id)!.salesCents);
		expect(got.get(none.id)).toBe(0);
		expect(eventSalesByIds(db, []).size).toBe(0);
	});
});
