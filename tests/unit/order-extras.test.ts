import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { lots, orders } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { overrideAverageCost, recordOpening } from '../../src/lib/server/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { createLot } from '../../src/lib/server/kitchen/lots';
import { cascadeCosts } from '../../src/lib/server/kitchen/cascade';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createOrder, type OrderLineInput } from '../../src/lib/server/orders/orders';
import { orderNeeds } from '../../src/lib/server/orders/needs';
import { pickUpOrder, undoPickup } from '../../src/lib/server/orders/pickup';
import { cancelOrder } from '../../src/lib/server/orders/payments';
import { addExtra, listExtras, removeExtra } from '../../src/lib/server/orders/extras';
import { orderProfit } from '../../src/lib/server/reports/orders';
import { plannedShortfalls } from '../../src/lib/server/inventory/shopping';
import { updateSettings } from '../../src/lib/server/settings';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);

let db: AppDb;
let napkins: string;
let drizzle: string;
let cake: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	napkins = createItem(db, {
		name: 'Napkins',
		kind: 'supply',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	recordOpening(db, {
		itemId: napkins,
		qtyBase: 100,
		unitCostCents: 2,
		occurredAt: NOW - 3 * DAY,
		userId: null
	});
	drizzle = createItem(db, {
		name: 'Strawberry drizzle',
		kind: 'made',
		dimension: 'volume',
		displayUnit: 'ml',
		basePerBatch: 480
	}).id;
	cake = createProduct(db, {
		name: 'Cheesecake',
		priceCents: 3000,
		taxable: false,
		forSale: true
	}).id;
	addStockByHand(db, {
		productId: cake,
		qty: 5,
		unitCostCents: 800,
		frozen: false,
		occurredAt: NOW - DAY,
		userId: null
	});
});

const line = (): OrderLineInput => ({ kind: 'product', productId: cake, qty: 1, discount: null });
const order = () =>
	createOrder(
		db,
		{
			customer: { name: 'Quinn' },
			dueDate: '2026-12-12',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines: [line()],
			status: 'confirmed'
		},
		null,
		NOW - 2 * DAY
	).id;
const drizzleLot = (ml: number, cents: number | null) =>
	createLot(db, {
		itemId: drizzle,
		sessionId: null,
		madeBase: ml,
		basePerBatch: 480,
		unitLabel: 'ml',
		unitCostCents: cents,
		location: 'fridge',
		kit: false,
		occurredAt: NOW - DAY,
		userId: null
	});
const orderRow = (id: string) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const fieldsOf = (fn: () => void) => {
	try {
		fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('did not throw');
};

describe('order extras', () => {
	it("an extra counts in the order's needs", () => {
		const o = order();
		addExtra(db, o, { itemId: drizzle, qty: 4, unit: 'floz' });
		expect(listExtras(db, o)).toMatchObject([
			{ name: 'Strawberry drizzle', amountText: '4 fl oz' }
		]);
		const need = orderNeeds(db, o).ingredients.find((i) => i.itemId === drizzle)!;
		expect(need.neededBase).toBeCloseTo(118.29, 2);
		expect(need.shortBase).toBeCloseTo(118.29, 2);
	});

	it('an extra is in the estimate', () => {
		const o = order();
		const before = orderProfit(db, o)!.cogsCents;
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		expect(orderProfit(db, o)!.cogsCents).toBe(before + 10);
	});

	it('an extra with no cost is named missing', () => {
		const o = order();
		addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		const p = orderProfit(db, o)!;
		expect(p.missingItems).toContain('Strawberry drizzle');
		expect(p.costsMissing).toBe(true);
	});

	it('picking up takes the extras and costs them', () => {
		const lot = drizzleLot(240, 1);
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		pickUpOrder(db, o, null, NOW);
		expect(getItem(db, napkins)!.onHandBase).toBe(95);
		expect(db.select().from(lots).where(eq(lots.id, lot)).get()!.remainingBase).toBe(140);
		expect(orderRow(o)).toMatchObject({ costCents: 800 + 10 + 100, costIncomplete: false });
		expect(orderProfit(db, o)!.cogsCents).toBe(910);
	});

	it('an extra short in its lots leaves the cost incomplete', () => {
		drizzleLot(50, 1);
		const o = order();
		addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		pickUpOrder(db, o, null, NOW);
		expect(orderRow(o).costIncomplete).toBe(true);
	});

	it('moving back from picked up returns the extras', () => {
		const lot = drizzleLot(100, 1);
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		pickUpOrder(db, o, null, NOW);
		expect(db.select().from(lots).where(eq(lots.id, lot)).get()!.status).toBe('closed');
		undoPickup(db, o, 'Not yet', NOW + 1000);
		expect(getItem(db, napkins)!.onHandBase).toBe(100);
		expect(db.select().from(lots).where(eq(lots.id, lot)).get()).toMatchObject({
			remainingBase: 100,
			status: 'open'
		});
	});

	it("extras can't change once picked up", () => {
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		pickUpOrder(db, o, null, NOW);
		const id = listExtras(db, o)[0].id;
		const msg = { extra: 'Move the order back from Picked up first' };
		expect(fieldsOf(() => addExtra(db, o, { itemId: napkins, qty: 1, unit: 'each' }))).toEqual(msg);
		expect(fieldsOf(() => removeExtra(db, id))).toEqual(msg);
	});

	it("a cancelled order's extras can't change", () => {
		const o = order();
		cancelOrder(db, o, null, null, NOW);
		expect(fieldsOf(() => addExtra(db, o, { itemId: napkins, qty: 1, unit: 'each' }))).toEqual({
			extra: 'Reopen the order first'
		});
	});

	it('refuses a unit of another measure', () => {
		const o = order();
		expect(fieldsOf(() => addExtra(db, o, { itemId: napkins, qty: 1, unit: 'g' }))).toEqual({
			unit: 'Pick a count unit for Napkins'
		});
	});

	it("an open order's extras are on the shopping list", () => {
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 150, unit: 'each' });
		const l = plannedShortfalls(db, '2026-12-08').find((x) => x.itemId === napkins)!;
		expect(l.shortBase).toBe(50);
		expect(l.orders).toHaveLength(1);
	});

	it("re-costing a picked-up order keeps its extras' cost", () => {
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		pickUpOrder(db, o, null, NOW);
		expect(orderRow(o).costCents).toBe(810);
		// Earlier stock at another cost moves the cake's average on the pickup day.
		addStockByHand(db, {
			productId: cake,
			qty: 5,
			unitCostCents: 1200,
			frozen: false,
			occurredAt: NOW - 2 * DAY,
			userId: null
		});
		cascadeCosts(db, [], NOW - 2 * DAY, [{ productId: cake, at: NOW - 2 * DAY }]);
		expect(orderRow(o).costCents).toBe(1000 + 10);
	});

	it("re-costing a made extra's lot re-totals the picked-up order", () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(db, {
			itemId: flour,
			qtyBase: 10000,
			unitCostCents: 1,
			occurredAt: NOW - 5 * DAY,
			userId: null
		});
		const recipeId = saveRecipe(
			db,
			recipeDraft({
				name: 'Sprinkles',
				yieldCount: '30',
				stages: [stageDraft({ key: 'mix', name: 'Mix', unit: 'count', countLabel: 'pinch' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'mix' })]
			})
		);
		const stage = getRecipe(db, recipeId)!.stages[0];
		saveSession(db, {
			recipeId,
			from: { kind: 'scratch', batches: 1 },
			stopStageId: stage.id,
			count: 30,
			location: 'pantry',
			links: {},
			occurredAt: NOW - DAY,
			userId: null,
			orderId: null
		} as SaveInput);
		const o = order();
		addExtra(db, o, { itemId: stage.outputItem!.id, qty: 10, unit: 'each' });
		pickUpOrder(db, o, null, NOW);
		// The cake at 800 and 10 sprinkles at 20¢.
		expect(orderRow(o).costCents).toBe(1000);
		// A back-dated flour cost re-costs the sprinkles at 30¢.
		overrideAverageCost(db, {
			itemId: flour,
			unitCostCents: 2,
			occurredAt: NOW - 4 * DAY,
			userId: null
		});
		expect(orderRow(o).costCents).toBe(800 + 300);
	});

	it('removing an extra drops it', () => {
		const o = order();
		addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		removeExtra(db, listExtras(db, o)[0].id);
		expect(listExtras(db, o)).toEqual([]);
	});
});
