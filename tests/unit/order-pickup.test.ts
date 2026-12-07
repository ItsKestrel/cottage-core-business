import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	lots,
	orderLines,
	orders,
	productMovements,
	products
} from '../../src/lib/server/db/schema';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { ValidationError } from '../../src/lib/server/errors';
import {
	createOrder,
	setStatusByHand,
	type OrderLineInput
} from '../../src/lib/server/orders/orders';
import { setAside } from '../../src/lib/server/orders/set-aside';
import { pickUpOrder, pickupPreview, undoPickup } from '../../src/lib/server/orders/pickup';
import { cancelOrder } from '../../src/lib/server/orders/payments';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 27, 12);
let db: AppDb;
let cookie: string;
let recipeId: string;
let bakeStage: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, {
		name: 'Sugar cookie',
		priceCents: 250,
		taxable: false,
		forSale: true
	}).id;
	const flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flour,
		qtyBase: 100000,
		unitCostCents: 1,
		occurredAt: NOW - 30 * DAY,
		userId: null
	});
	// 30 cookies a batch from 600 g of flour: 20 cents a cookie.
	recipeId = saveRecipe(
		db,
		recipeDraft({
			name: 'Cookies',
			yieldCount: '30',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
	bakeStage = getRecipe(db, recipeId)!.stages[0].id;
});

const stock = (qty: number, cents: number) =>
	addStockByHand(db, {
		productId: cookie,
		qty,
		unitCostCents: cents,
		frozen: false,
		occurredAt: NOW - DAY,
		userId: null
	});

const order = (lines: OrderLineInput[]) =>
	createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: '2026-11-28',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines,
			status: 'confirmed'
		},
		null,
		NOW - 2 * DAY
	).id;

const productLine = (qty: number): OrderLineInput => ({
	kind: 'product',
	productId: cookie,
	qty,
	discount: null
});
const customLine = (
	qty: number,
	recipe: string | null = recipeId
): Extract<OrderLineInput, { kind: 'custom' }> => ({
	kind: 'custom',
	description: 'Decorated cookies',
	qty,
	priceCents: 400,
	recipeId: recipe,
	taxable: false,
	discount: null
});

const fresh = () => db.select().from(products).where(eq(products.id, cookie)).get()!.freshQty;
const orderRow = (id: string) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const linesOf = (id: string) =>
	db.select().from(orderLines).where(eq(orderLines.orderId, id)).all();
const lotRow = (id: string) => db.select().from(lots).where(eq(lots.id, id)).get()!;

/** One batch to the last stage, for an order or not, made `daysAgo` days back. */
function make(orderId: string | null, daysAgo: number, count = 30): string {
	const r = saveSession(db, {
		recipeId,
		from: { kind: 'scratch', batches: 1 },
		stopStageId: bakeStage,
		count,
		location: 'pantry',
		links: {},
		occurredAt: NOW - daysAgo * DAY,
		userId: null,
		orderId
	} as SaveInput);
	return db.select().from(lots).where(eq(lots.sessionId, r.sessionId)).get()!.id;
}

describe('pickUpOrder', () => {
	it('takes the stock and fixes the line cost at the average', () => {
		stock(5, 120);
		const o = order([productLine(2)]);
		pickUpOrder(db, o, null, NOW);
		expect(fresh()).toBe(3);
		expect(linesOf(o)[0]).toMatchObject({ unitCostCents: 120, costCents: 240 });
		expect(orderRow(o)).toMatchObject({
			status: 'picked_up',
			statusAuto: false,
			pickedUpAt: NOW,
			costCents: 240,
			costIncomplete: false
		});
		const m = db.select().from(productMovements).where(eq(productMovements.type, 'order')).get()!;
		expect(m).toMatchObject({ orderLineId: linesOf(o)[0].id, freshDelta: -2, unitCostCents: 120 });
	});

	it('warns about short stock but still picks up, taking stock below zero', () => {
		stock(1, 120);
		const o = order([productLine(3)]);
		expect(pickupPreview(db, o).shortages).toEqual([
			'Only 1 Sugar cookie in stock; this takes 3 (stock goes to -2)'
		]);
		pickUpOrder(db, o, null, NOW);
		expect(fresh()).toBe(-2);
		expect(orderRow(o).status).toBe('picked_up');
	});

	it('has no shortages when there is enough', () => {
		stock(5, 120);
		expect(pickupPreview(db, order([productLine(5)])).shortages).toEqual([]);
	});

	it('leaves the cost incomplete when the product has no cost yet', () => {
		const o = order([productLine(1)]);
		pickUpOrder(db, o, null, NOW);
		expect(linesOf(o)[0]).toMatchObject({ unitCostCents: null, costCents: 0 });
		expect(orderRow(o).costIncomplete).toBe(true);
	});

	it("a custom line uses this order's finished lots only", () => {
		const untagged = make(null, 5);
		const o = order([customLine(20)]);
		const other = order([customLine(10)]);
		const otherLot = make(other, 4);
		const mine = make(o, 3);
		pickUpOrder(db, o, null, NOW);
		expect(lotRow(untagged).remainingBase).toBe(30);
		expect(lotRow(otherLot).remainingBase).toBe(30);
		expect(lotRow(mine).remainingBase).toBeCloseTo(10, 9);
		const unit = lotRow(mine).unitCostCents!;
		expect(unit).toBeCloseTo(20, 9);
		const [line] = linesOf(o);
		expect(line.unitCostCents).toBeCloseTo(unit, 9);
		expect(line.costCents).toBeCloseTo(20 * unit, 9);
		expect(orderRow(o).costIncomplete).toBe(false);
	});

	it('a custom line with no recipe takes its rough cost at pickup', () => {
		const o = order([{ ...customLine(2, null), roughCostCents: 900 }]);
		pickUpOrder(db, o, null, NOW);
		expect(linesOf(o)[0]).toMatchObject({ unitCostCents: 900, costCents: 1800 });
		expect(orderRow(o).costIncomplete).toBe(false);
	});

	it('a custom line with no lots of its own, or no recipe, has no cost', () => {
		make(null, 5);
		const o = order([customLine(5), customLine(2, null)]);
		pickUpOrder(db, o, null, NOW);
		expect(linesOf(o).map((l) => [l.unitCostCents, l.costCents])).toEqual([
			[null, 0],
			[null, 0]
		]);
		expect(orderRow(o)).toMatchObject({ costCents: 0, costIncomplete: true });
	});

	it('refuses a cancelled or already picked-up order', () => {
		const o = order([productLine(1)]);
		pickUpOrder(db, o, null, NOW);
		expect(() => pickUpOrder(db, o, null, NOW)).toThrow();
		const c = order([productLine(1)]);
		cancelOrder(db, c, null, null, NOW);
		expect(() => pickUpOrder(db, c, null, NOW)).toThrow();
	});
});

describe('set-aside custom lines', () => {
	/** An untagged finished lot trimmed to `items` finished items. */
	const spare = (items: number) => make(null, 5, items);

	it('takes a set-aside custom line from finished lots not made for an order', () => {
		const lot = spare(2);
		const o = order([customLine(2)]);
		setAside(db, o, linesOf(o)[0].id, 2, NOW);
		pickUpOrder(db, o, null, NOW);
		expect(linesOf(o)[0].unitCostCents).not.toBeNull();
		expect(lotRow(lot).remainingBase).toBe(0);
	});

	it('skips lots made for another open order', () => {
		const other = order([customLine(10)]);
		const lot = make(other, 4);
		const o = order([customLine(2)]);
		setAside(db, o, linesOf(o)[0].id, 2, NOW);
		pickUpOrder(db, o, null, NOW);
		expect(linesOf(o)[0].unitCostCents).toBeNull();
		expect(lotRow(lot).remainingBase).toBe(30);
	});

	it('takes only the set-aside part from untagged lots', () => {
		const lot = spare(5);
		const o = order([customLine(3)]);
		setAside(db, o, linesOf(o)[0].id, 1, NOW);
		pickUpOrder(db, o, null, NOW);
		expect(lotRow(lot).remainingBase).toBeCloseTo(4, 9);
		expect(linesOf(o)[0].unitCostCents).toBeNull();
	});

	it('uses the own lot first, then the untagged lot for the rest of the set-aside part', () => {
		const untagged = spare(5);
		const o = order([customLine(3)]);
		const own = make(o, 3, 1);
		setAside(db, o, linesOf(o)[0].id, 2, NOW);
		pickUpOrder(db, o, null, NOW);
		expect(lotRow(own).remainingBase).toBeCloseTo(0, 9);
		expect(lotRow(untagged).remainingBase).toBeCloseTo(3, 9);
		expect(linesOf(o)[0].unitCostCents).not.toBeNull();
		expect(orderRow(o).costIncomplete).toBe(false);
	});

	it('undo pickup restores the untagged lot', () => {
		const lot = spare(2);
		const o = order([customLine(2)]);
		setAside(db, o, linesOf(o)[0].id, 2, NOW);
		pickUpOrder(db, o, null, NOW);
		undoPickup(db, o, 'oops', NOW);
		expect(lotRow(lot).remainingBase).toBe(2);
	});
});

describe('undoPickup', () => {
	it('puts the stock and lots back, clears the costs and makes it Ready', () => {
		stock(5, 120);
		const o = order([productLine(2), customLine(20)]);
		const mine = make(o, 3);
		pickUpOrder(db, o, null, NOW);
		undoPickup(db, o, 'Moved back from Picked up', NOW + 1000);
		expect(fresh()).toBe(5);
		expect(lotRow(mine)).toMatchObject({ remainingBase: 30, status: 'open' });
		expect(linesOf(o).map((l) => [l.unitCostCents, l.costCents])).toEqual([
			[null, 0],
			[null, 0]
		]);
		expect(orderRow(o)).toMatchObject({
			status: 'ready',
			pickedUpAt: null,
			costCents: 0,
			costIncomplete: false
		});
		// Voided, not deleted.
		const m = db.select().from(productMovements).where(eq(productMovements.type, 'order')).get()!;
		expect(m).toMatchObject({ voidReason: 'Moved back from Picked up' });
		expect(
			db
				.select()
				.from(productMovements)
				.where(and(eq(productMovements.type, 'order'), isNull(productMovements.voidedAt)))
				.all()
		).toEqual([]);
	});

	it('voiding a session whose lot went to a picked-up order says to move the order back', () => {
		const o = order([customLine(20)]);
		const mine = make(o, 3);
		pickUpOrder(db, o, null, NOW);
		const n = orderRow(o).number;
		try {
			voidSession(db, lotRow(mine).sessionId!, 'oops', NOW + 1000);
			throw new Error('voided');
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields).toEqual({
				session: `Move order #${n} back from Picked up first`
			});
		}
		undoPickup(db, o, 'Moved back from Picked up', NOW + 2000);
		expect(() => voidSession(db, lotRow(mine).sessionId!, 'oops', NOW + 3000)).not.toThrow();
	});

	it('a lot the pickup used up re-opens', () => {
		const o = order([customLine(30)]);
		const mine = make(o, 3);
		pickUpOrder(db, o, null, NOW);
		expect(lotRow(mine).status).toBe('closed');
		undoPickup(db, o, 'Moved back from Picked up', NOW + 1000);
		expect(lotRow(mine)).toMatchObject({ remainingBase: 30, status: 'open' });
	});

	it('setting a status by hand moves a picked-up order back first', () => {
		stock(5, 120);
		const o = order([productLine(2)]);
		pickUpOrder(db, o, null, NOW);
		setStatusByHand(db, o, 'confirmed');
		expect(fresh()).toBe(5);
		expect(orderRow(o)).toMatchObject({ status: 'confirmed', statusAuto: false, pickedUpAt: null });
		const m = db.select().from(productMovements).where(eq(productMovements.type, 'order')).get()!;
		expect(m.voidReason).toBe('Moved back from Picked up');
		// And it can be picked up again.
		pickUpOrder(db, o, null, NOW + 2000);
		expect(fresh()).toBe(3);
	});
});
