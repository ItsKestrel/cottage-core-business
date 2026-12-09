import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { lots, orderLines, orders, productMovements, products } from '../../src/lib/core/db/schema';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { ValidationError } from '../../src/lib/core/errors';
import {
	createOrder,
	setStatusByHand,
	type OrderLineInput
} from '../../src/lib/core/orders/orders';
import { setAside } from '../../src/lib/core/orders/set-aside';
import { pickUpOrder, pickupPreview, undoPickup } from '../../src/lib/core/orders/pickup';
import { cancelOrder } from '../../src/lib/core/orders/payments';
import { updateSettings } from '../../src/lib/core/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let cookie: string;
let recipeId: string;
let bakeStage: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = (
		await createProduct(db, {
			name: 'Sugar cookie',
			priceCents: 250,
			taxable: false,
			forSale: true
		})
	).id;
	const flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	await recordOpening(db, {
		itemId: flour,
		qtyBase: 100000,
		unitCostCents: 1,
		occurredAt: NOW - 30 * DAY,
		userId: null
	});
	// 30 cookies a batch from 600 g of flour: 20 cents a cookie.
	recipeId = await saveRecipe(
		db,
		recipeDraft({
			name: 'Cookies',
			yieldCount: '30',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
	bakeStage = (await getRecipe(db, recipeId))!.stages[0].id;
});

const stock = async (qty: number, cents: number) =>
	await addStockByHand(db, {
		productId: cookie,
		qty,
		unitCostCents: cents,
		frozen: false,
		occurredAt: NOW - DAY,
		userId: null
	});

const order = async (lines: OrderLineInput[]) =>
	(
		await createOrder(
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
		)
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

const fresh = async () =>
	(await db.select().from(products).where(eq(products.id, cookie)).get())!.freshQty;
const orderRow = async (id: string) =>
	(await db.select().from(orders).where(eq(orders.id, id)).get())!;
const linesOf = async (id: string) =>
	await db.select().from(orderLines).where(eq(orderLines.orderId, id)).all();
const lotRow = async (id: string) => (await db.select().from(lots).where(eq(lots.id, id)).get())!;

/** One batch to the last stage, for an order or not, made `daysAgo` days back. */
async function make(orderId: string | null, daysAgo: number, count = 30): Promise<string> {
	const r = await saveSession(db, {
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
	return (await db.select().from(lots).where(eq(lots.sessionId, r.sessionId)).get())!.id;
}

describe('pickUpOrder', () => {
	it('takes the stock and fixes the line cost at the average', async () => {
		await stock(5, 120);
		const o = await order([productLine(2)]);
		await pickUpOrder(db, o, null, NOW);
		expect(await fresh()).toBe(3);
		expect((await linesOf(o))[0]).toMatchObject({ unitCostCents: 120, costCents: 240 });
		expect(await orderRow(o)).toMatchObject({
			status: 'picked_up',
			statusAuto: false,
			pickedUpAt: NOW,
			costCents: 240,
			costIncomplete: false
		});
		const m = (await db
			.select()
			.from(productMovements)
			.where(eq(productMovements.type, 'order'))
			.get())!;
		expect(m).toMatchObject({
			orderLineId: (await linesOf(o))[0].id,
			freshDelta: -2,
			unitCostCents: 120
		});
	});

	it('warns about short stock but still picks up, taking stock below zero', async () => {
		await stock(1, 120);
		const o = await order([productLine(3)]);
		expect((await pickupPreview(db, o)).shortages).toEqual([
			'Only 1 Sugar cookie in stock; this takes 3 (stock goes to -2)'
		]);
		await pickUpOrder(db, o, null, NOW);
		expect(await fresh()).toBe(-2);
		expect((await orderRow(o)).status).toBe('picked_up');
	});

	it('has no shortages when there is enough', async () => {
		await stock(5, 120);
		expect((await pickupPreview(db, await order([productLine(5)]))).shortages).toEqual([]);
	});

	it('leaves the cost incomplete when the product has no cost yet', async () => {
		const o = await order([productLine(1)]);
		await pickUpOrder(db, o, null, NOW);
		expect((await linesOf(o))[0]).toMatchObject({ unitCostCents: null, costCents: 0 });
		expect((await orderRow(o)).costIncomplete).toBe(true);
	});

	it("a custom line uses this order's finished lots only", async () => {
		const untagged = await make(null, 5);
		const o = await order([customLine(20)]);
		const other = await order([customLine(10)]);
		const otherLot = await make(other, 4);
		const mine = await make(o, 3);
		await pickUpOrder(db, o, null, NOW);
		expect((await lotRow(untagged)).remainingBase).toBe(30);
		expect((await lotRow(otherLot)).remainingBase).toBe(30);
		expect((await lotRow(mine)).remainingBase).toBeCloseTo(10, 9);
		const unit = (await lotRow(mine)).unitCostCents!;
		expect(unit).toBeCloseTo(20, 9);
		const [line] = await linesOf(o);
		expect(line.unitCostCents).toBeCloseTo(unit, 9);
		expect(line.costCents).toBeCloseTo(20 * unit, 9);
		expect((await orderRow(o)).costIncomplete).toBe(false);
	});

	it('a custom line with no recipe takes its rough cost at pickup', async () => {
		const o = await order([{ ...customLine(2, null), roughCostCents: 900 }]);
		await pickUpOrder(db, o, null, NOW);
		expect((await linesOf(o))[0]).toMatchObject({ unitCostCents: 900, costCents: 1800 });
		expect((await orderRow(o)).costIncomplete).toBe(false);
	});

	it('a custom line with no lots of its own, or no recipe, has no cost', async () => {
		await make(null, 5);
		const o = await order([customLine(5), customLine(2, null)]);
		await pickUpOrder(db, o, null, NOW);
		expect((await linesOf(o)).map((l) => [l.unitCostCents, l.costCents])).toEqual([
			[null, 0],
			[null, 0]
		]);
		expect(await orderRow(o)).toMatchObject({ costCents: 0, costIncomplete: true });
	});

	it('refuses a cancelled or already picked-up order', async () => {
		const o = await order([productLine(1)]);
		await pickUpOrder(db, o, null, NOW);
		await expect(pickUpOrder(db, o, null, NOW)).rejects.toThrow();
		const c = await order([productLine(1)]);
		await cancelOrder(db, c, null, null, NOW);
		await expect(pickUpOrder(db, c, null, NOW)).rejects.toThrow();
	});
});

describe('set-aside custom lines', () => {
	/** An untagged finished lot trimmed to `items` finished items. */
	const spare = async (items: number) => await make(null, 5, items);

	it('takes a set-aside custom line from finished lots not made for an order', async () => {
		const lot = await spare(2);
		const o = await order([customLine(2)]);
		await setAside(db, o, (await linesOf(o))[0].id, 2, NOW);
		await pickUpOrder(db, o, null, NOW);
		expect((await linesOf(o))[0].unitCostCents).not.toBeNull();
		expect((await lotRow(lot)).remainingBase).toBe(0);
	});

	it('skips lots made for another open order', async () => {
		const other = await order([customLine(10)]);
		const lot = await make(other, 4);
		const o = await order([customLine(2)]);
		await setAside(db, o, (await linesOf(o))[0].id, 2, NOW);
		await pickUpOrder(db, o, null, NOW);
		expect((await linesOf(o))[0].unitCostCents).toBeNull();
		expect((await lotRow(lot)).remainingBase).toBe(30);
	});

	it('takes only the set-aside part from untagged lots', async () => {
		const lot = await spare(5);
		const o = await order([customLine(3)]);
		await setAside(db, o, (await linesOf(o))[0].id, 1, NOW);
		await pickUpOrder(db, o, null, NOW);
		expect((await lotRow(lot)).remainingBase).toBeCloseTo(4, 9);
		expect((await linesOf(o))[0].unitCostCents).toBeNull();
	});

	it('uses the own lot first, then the untagged lot for the rest of the set-aside part', async () => {
		const untagged = await spare(5);
		const o = await order([customLine(3)]);
		const own = await make(o, 3, 1);
		await setAside(db, o, (await linesOf(o))[0].id, 2, NOW);
		await pickUpOrder(db, o, null, NOW);
		expect((await lotRow(own)).remainingBase).toBeCloseTo(0, 9);
		expect((await lotRow(untagged)).remainingBase).toBeCloseTo(3, 9);
		expect((await linesOf(o))[0].unitCostCents).not.toBeNull();
		expect((await orderRow(o)).costIncomplete).toBe(false);
	});

	it('undo pickup restores the untagged lot', async () => {
		const lot = await spare(2);
		const o = await order([customLine(2)]);
		await setAside(db, o, (await linesOf(o))[0].id, 2, NOW);
		await pickUpOrder(db, o, null, NOW);
		await undoPickup(db, o, 'oops', NOW);
		expect((await lotRow(lot)).remainingBase).toBe(2);
	});
});

describe('undoPickup', () => {
	it('puts the stock and lots back, clears the costs and makes it Ready', async () => {
		await stock(5, 120);
		const o = await order([productLine(2), customLine(20)]);
		const mine = await make(o, 3);
		await pickUpOrder(db, o, null, NOW);
		await undoPickup(db, o, 'Moved back from Picked up', NOW + 1000);
		expect(await fresh()).toBe(5);
		expect(await lotRow(mine)).toMatchObject({ remainingBase: 30, status: 'open' });
		expect((await linesOf(o)).map((l) => [l.unitCostCents, l.costCents])).toEqual([
			[null, 0],
			[null, 0]
		]);
		expect(await orderRow(o)).toMatchObject({
			status: 'ready',
			pickedUpAt: null,
			costCents: 0,
			costIncomplete: false
		});
		// Voided, not deleted.
		const m = (await db
			.select()
			.from(productMovements)
			.where(eq(productMovements.type, 'order'))
			.get())!;
		expect(m).toMatchObject({ voidReason: 'Moved back from Picked up' });
		expect(
			await db
				.select()
				.from(productMovements)
				.where(and(eq(productMovements.type, 'order'), isNull(productMovements.voidedAt)))
				.all()
		).toEqual([]);
	});

	it('voiding a session whose lot went to a picked-up order says to move the order back', async () => {
		const o = await order([customLine(20)]);
		const mine = await make(o, 3);
		await pickUpOrder(db, o, null, NOW);
		const n = (await orderRow(o)).number;
		try {
			await voidSession(db, (await lotRow(mine)).sessionId!, 'oops', NOW + 1000);
			throw new Error('voided');
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields).toEqual({
				session: `Move order #${n} back from Picked up first`
			});
		}
		await undoPickup(db, o, 'Moved back from Picked up', NOW + 2000);
		await voidSession(db, (await lotRow(mine)).sessionId!, 'oops', NOW + 3000);
	});

	it('a lot the pickup used up re-opens', async () => {
		const o = await order([customLine(30)]);
		const mine = await make(o, 3);
		await pickUpOrder(db, o, null, NOW);
		expect((await lotRow(mine)).status).toBe('closed');
		await undoPickup(db, o, 'Moved back from Picked up', NOW + 1000);
		expect(await lotRow(mine)).toMatchObject({ remainingBase: 30, status: 'open' });
	});

	it('setting a status by hand moves a picked-up order back first', async () => {
		await stock(5, 120);
		const o = await order([productLine(2)]);
		await pickUpOrder(db, o, null, NOW);
		await setStatusByHand(db, o, 'confirmed');
		expect(await fresh()).toBe(5);
		expect(await orderRow(o)).toMatchObject({
			status: 'confirmed',
			statusAuto: false,
			pickedUpAt: null
		});
		const m = (await db
			.select()
			.from(productMovements)
			.where(eq(productMovements.type, 'order'))
			.get())!;
		expect(m.voidReason).toBe('Moved back from Picked up');
		// And it can be picked up again.
		await pickUpOrder(db, o, null, NOW + 2000);
		expect(await fresh()).toBe(3);
	});
});
