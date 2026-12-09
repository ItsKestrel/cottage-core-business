import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { lots, orders } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { overrideAverageCost, recordOpening } from '../../src/lib/core/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { createLot } from '../../src/lib/core/kitchen/lots';
import { cascadeCosts } from '../../src/lib/core/kitchen/cascade';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createOrder, type OrderLineInput } from '../../src/lib/core/orders/orders';
import { orderNeeds } from '../../src/lib/core/orders/needs';
import { pickUpOrder, undoPickup } from '../../src/lib/core/orders/pickup';
import { cancelOrder } from '../../src/lib/core/orders/payments';
import { addExtra, listExtras, removeExtra } from '../../src/lib/core/orders/extras';
import { orderProfit } from '../../src/lib/core/reports/orders';
import { plannedShortfalls } from '../../src/lib/core/inventory/shopping';
import { updateSettings } from '../../src/lib/core/settings';
import { openTestDb } from './helpers/db';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);

let db: CoreDb;
let napkins: string;
let drizzle: string;
let cake: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	napkins = (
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
		occurredAt: NOW - 3 * DAY,
		userId: null
	});
	drizzle = (
		await createItem(db, {
			name: 'Strawberry drizzle',
			kind: 'made',
			dimension: 'volume',
			displayUnit: 'ml',
			basePerBatch: 480
		})
	).id;
	cake = (
		await createProduct(db, {
			name: 'Cheesecake',
			priceCents: 3000,
			taxable: false,
			forSale: true
		})
	).id;
	await addStockByHand(db, {
		productId: cake,
		qty: 5,
		unitCostCents: 800,
		frozen: false,
		occurredAt: NOW - DAY,
		userId: null
	});
});

const line = (): OrderLineInput => ({ kind: 'product', productId: cake, qty: 1, discount: null });
const order = async () =>
	(
		await createOrder(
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
		)
	).id;
const drizzleLot = async (ml: number, cents: number | null) =>
	await createLot(db, {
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
const orderRow = async (id: string) =>
	(await db.select().from(orders).where(eq(orders.id, id)).get())!;
const fieldsOf = async (fn: () => unknown) => {
	try {
		await fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('did not throw');
};

describe('order extras', () => {
	it("an extra counts in the order's needs", async () => {
		const o = await order();
		await addExtra(db, o, { itemId: drizzle, qty: 4, unit: 'floz' });
		expect(await listExtras(db, o)).toMatchObject([
			{ name: 'Strawberry drizzle', amountText: '4 fl oz' }
		]);
		const need = (await orderNeeds(db, o)).ingredients.find((i) => i.itemId === drizzle)!;
		expect(need.neededBase).toBeCloseTo(118.29, 2);
		expect(need.shortBase).toBeCloseTo(118.29, 2);
	});

	it('an extra is in the estimate', async () => {
		const o = await order();
		const before = (await orderProfit(db, o))!.cogsCents;
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		expect((await orderProfit(db, o))!.cogsCents).toBe(before + 10);
	});

	it('an extra with no cost is named missing', async () => {
		const o = await order();
		await addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		const p = (await orderProfit(db, o))!;
		expect(p.missingItems).toContain('Strawberry drizzle');
		expect(p.costsMissing).toBe(true);
	});

	it('picking up takes the extras and costs them', async () => {
		const lot = await drizzleLot(240, 1);
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		await addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		await pickUpOrder(db, o, null, NOW);
		expect((await getItem(db, napkins))!.onHandBase).toBe(95);
		expect((await db.select().from(lots).where(eq(lots.id, lot)).get())!.remainingBase).toBe(140);
		expect(await orderRow(o)).toMatchObject({ costCents: 800 + 10 + 100, costIncomplete: false });
		expect((await orderProfit(db, o))!.cogsCents).toBe(910);
	});

	it('an extra short in its lots leaves the cost incomplete', async () => {
		await drizzleLot(50, 1);
		const o = await order();
		await addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		await pickUpOrder(db, o, null, NOW);
		expect((await orderRow(o)).costIncomplete).toBe(true);
	});

	it('moving back from picked up returns the extras', async () => {
		const lot = await drizzleLot(100, 1);
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		await addExtra(db, o, { itemId: drizzle, qty: 100, unit: 'ml' });
		await pickUpOrder(db, o, null, NOW);
		expect((await db.select().from(lots).where(eq(lots.id, lot)).get())!.status).toBe('closed');
		await undoPickup(db, o, 'Not yet', NOW + 1000);
		expect((await getItem(db, napkins))!.onHandBase).toBe(100);
		expect(await db.select().from(lots).where(eq(lots.id, lot)).get()).toMatchObject({
			remainingBase: 100,
			status: 'open'
		});
	});

	it("extras can't change once picked up", async () => {
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		await pickUpOrder(db, o, null, NOW);
		const id = (await listExtras(db, o))[0].id;
		const msg = { extra: 'Move the order back from Picked up first' };
		expect(
			await fieldsOf(async () => await addExtra(db, o, { itemId: napkins, qty: 1, unit: 'each' }))
		).toEqual(msg);
		expect(await fieldsOf(async () => await removeExtra(db, id))).toEqual(msg);
	});

	it("a cancelled order's extras can't change", async () => {
		const o = await order();
		await cancelOrder(db, o, null, null, NOW);
		expect(
			await fieldsOf(async () => await addExtra(db, o, { itemId: napkins, qty: 1, unit: 'each' }))
		).toEqual({
			extra: 'Reopen the order first'
		});
	});

	it('refuses a unit of another measure', async () => {
		const o = await order();
		expect(
			await fieldsOf(async () => await addExtra(db, o, { itemId: napkins, qty: 1, unit: 'g' }))
		).toEqual({
			unit: 'Pick a count unit for Napkins'
		});
	});

	it("an open order's extras are on the shopping list", async () => {
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 150, unit: 'each' });
		const l = (await plannedShortfalls(db, '2026-12-08')).find((x) => x.itemId === napkins)!;
		expect(l.shortBase).toBe(50);
		expect(l.orders).toHaveLength(1);
	});

	it("re-costing a picked-up order keeps its extras' cost", async () => {
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		await pickUpOrder(db, o, null, NOW);
		expect((await orderRow(o)).costCents).toBe(810);
		// Earlier stock at another cost moves the cake's average on the pickup day.
		await addStockByHand(db, {
			productId: cake,
			qty: 5,
			unitCostCents: 1200,
			frozen: false,
			occurredAt: NOW - 2 * DAY,
			userId: null
		});
		await cascadeCosts(db, [], NOW - 2 * DAY, [{ productId: cake, at: NOW - 2 * DAY }]);
		expect((await orderRow(o)).costCents).toBe(1000 + 10);
	});

	it("re-costing a made extra's lot re-totals the picked-up order", async () => {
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
			qtyBase: 10000,
			unitCostCents: 1,
			occurredAt: NOW - 5 * DAY,
			userId: null
		});
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Sprinkles',
				yieldCount: '30',
				stages: [stageDraft({ key: 'mix', name: 'Mix', unit: 'count', countLabel: 'pinch' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'mix' })]
			})
		);
		const stage = (await getRecipe(db, recipeId))!.stages[0];
		await saveSession(db, {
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
		const o = await order();
		await addExtra(db, o, { itemId: stage.outputItem!.id, qty: 10, unit: 'each' });
		await pickUpOrder(db, o, null, NOW);
		// The cake at 800 and 10 sprinkles at 20¢.
		expect((await orderRow(o)).costCents).toBe(1000);
		// A back-dated flour cost re-costs the sprinkles at 30¢.
		await overrideAverageCost(db, {
			itemId: flour,
			unitCostCents: 2,
			occurredAt: NOW - 4 * DAY,
			userId: null
		});
		expect((await orderRow(o)).costCents).toBe(800 + 300);
	});

	it('removing an extra drops it', async () => {
		const o = await order();
		await addExtra(db, o, { itemId: napkins, qty: 5, unit: 'each' });
		await removeExtra(db, (await listExtras(db, o))[0].id);
		expect(await listExtras(db, o)).toEqual([]);
	});
});
