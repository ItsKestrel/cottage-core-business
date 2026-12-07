import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { archiveItem, createItem, updateItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { createLot, writeOffLot } from '../../src/lib/server/kitchen/lots';
import { inventoryValue } from '../../src/lib/server/reports/inventory';

let db: AppDb;
const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
});

function dough() {
	return createItem(db, {
		name: 'Cookie dough',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch'
	}).id;
}

const lot = (itemId: string, unitCostCents: number | null) =>
	createLot(db, {
		itemId,
		sessionId: null,
		madeBase: 2,
		basePerBatch: 1,
		unitLabel: 'batch',
		unitCostCents,
		location: 'fridge',
		kit: true,
		occurredAt: NOON('2026-11-24'),
		userId: null
	});

describe('inventoryValue', () => {
	it('values ingredients, open lots and finished goods', () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(db, {
			itemId: flour,
			qtyBase: 1000,
			unitCostCents: 0.5,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		const p = createProduct(db, { name: 'Cake', priceCents: 1000, taxable: false, forSale: true });
		addStockByHand(db, {
			productId: p.id,
			qty: 3,
			unitCostCents: 150,
			frozen: false,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		addStockByHand(db, {
			productId: p.id,
			qty: 2,
			unitCostCents: 150,
			frozen: true,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		const d = dough();
		const closed = lot(d, 400);
		writeOffLot(db, closed, {
			kind: 'tossed',
			reason: 'Mouldy',
			occurredAt: NOON('2026-11-25'),
			userId: null
		});
		const v = inventoryValue(db);
		const byLabel = Object.fromEntries(v.groups.map((g) => [g.label, g]));
		expect(v.groups.map((g) => g.label)).toEqual([
			'Ingredients & packaging',
			'Prep kits & made items waiting',
			'Finished goods: fresh',
			'Finished goods: frozen'
		]);
		expect(byLabel['Ingredients & packaging'].totalCents).toBe(500);
		expect(byLabel['Ingredients & packaging'].rows[0]).toMatchObject({
			id: flour,
			name: 'Flour',
			valueCents: 500,
			href: `/inventory/${flour}`
		});
		expect(byLabel['Prep kits & made items waiting'].rows).toEqual([]);
		expect(byLabel['Finished goods: fresh'].totalCents).toBe(450);
		expect(byLabel['Finished goods: frozen'].totalCents).toBe(300);
		expect(byLabel['Finished goods: fresh'].rows[0].href).toBe(`/products/${p.id}`);
		expect(v.totalCents).toBe(1250);
	});

	it('values an open lot and flags one with no cost', () => {
		const d = dough();
		const priced = lot(d, 400);
		lot(d, null);
		const g = inventoryValue(db).groups[1];
		expect(g.totalCents).toBe(800);
		expect(g.rows).toHaveLength(2);
		const rowFor = (id: string) => g.rows.find((r) => r.id === id)!;
		expect(rowFor(priced)).toMatchObject({
			valueCents: 800,
			href: `/inventory/${d}`,
			qtyText: '2 batches'
		});
		expect(g.rows.filter((r) => r.unpriced)).toHaveLength(1);
	});

	it('counts an archived item still on hand and flags stock with no cost', () => {
		const sugar = createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(db, {
			itemId: sugar,
			qtyBase: 200,
			unitCostCents: 1,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		archiveItem(db, sugar);
		const boxes = createItem(db, {
			name: 'Boxes',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		}).id;
		recordOpening(db, {
			itemId: boxes,
			qtyBase: 10,
			unitCostCents: 0,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		const g = inventoryValue(db).groups[0];
		expect(g.totalCents).toBe(200);
		const rowFor = (id: string) => g.rows.find((r) => r.id === id)!;
		expect(rowFor(sugar)).toMatchObject({ valueCents: 200 });
		expect(rowFor(sugar).unpriced).toBeUndefined();
		expect(rowFor(boxes)).toMatchObject({ valueCents: 0, unpriced: true });
	});
});

describe('item switches', () => {
	it('a No cost item is valued at 0 and not unpriced', () => {
		const input = {
			name: 'Tap water',
			kind: 'ingredient' as const,
			dimension: 'mass' as const,
			displayUnit: 'g' as const
		};
		const id = createItem(db, input).id;
		recordOpening(db, {
			itemId: id,
			qtyBase: 1000,
			unitCostCents: 0.5,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		updateItem(db, id, { ...input, noCost: true });
		const row = inventoryValue(db)
			.groups.flatMap((g) => g.rows)
			.find((r) => r.id === id)!;
		expect(row.valueCents).toBe(0);
		expect(row.unpriced).toBeUndefined();
	});

	it('an untracked item is left off the value report', () => {
		const id = createItem(db, {
			name: 'Napkins',
			kind: 'supply',
			dimension: 'count',
			displayUnit: 'each',
			untracked: true
		}).id;
		recordOpening(db, {
			itemId: id,
			qtyBase: 100,
			unitCostCents: 2,
			occurredAt: NOON('2026-11-01'),
			userId: null
		});
		const rows = inventoryValue(db).groups.flatMap((g) => g.rows);
		expect(rows.find((r) => r.id === id)).toBeUndefined();
	});

	it("an untracked made item's lots are left off the value report", () => {
		const d = dough();
		updateItem(db, d, {
			name: 'Cookie dough',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch',
			untracked: true
		});
		lot(d, 300);
		const names = inventoryValue(db).groups.flatMap((g) => g.rows.map((r) => r.name));
		expect(names).not.toContain('Cookie dough');
	});
});
