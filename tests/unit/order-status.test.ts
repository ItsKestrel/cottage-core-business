import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { lots, makeSessions, orders } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import {
	createOrder,
	getOrder,
	setOrderBatches,
	setStatusByHand,
	updateOrder,
	type OrderInput
} from '../../src/lib/core/orders/orders';
import { madeForOrder, orderProgress, refreshOrderStatus } from '../../src/lib/core/orders/status';
import { orderNeeds } from '../../src/lib/core/orders/needs';
import { setAside } from '../../src/lib/core/orders/set-aside';
import { updateSettings } from '../../src/lib/core/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let recipeId: string;
let doughStage: string;
let bakeStage: string;
let cookieProduct: string;
let doughProduct: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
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
		occurredAt: NOW,
		userId: null
	});
	// Cookies: a dough stage (in batches), then a bake stage of 30 cookies a batch.
	recipeId = await saveRecipe(
		db,
		recipeDraft({
			name: 'Cookies',
			yieldCount: '30',
			stages: [
				stageDraft({ key: 'dough', name: 'Dough', unit: 'batch' }),
				stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
			],
			lines: [ingDraft(flour, { amount: '500', stage: 'dough' })]
		})
	);
	const stages = (await getRecipe(db, recipeId))!.stages;
	doughStage = stages.find((s) => s.name === 'Dough')!.id;
	bakeStage = stages.find((s) => s.name === 'Bake')!.id;
	const product = async (name: string, itemId: string, unit: string) => {
		const id = (await createProduct(db, { name, priceCents: 300, taxable: false, forSale: true }))
			.id;
		await saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount: '1', unit }]);
		return id;
	};
	cookieProduct = await product(
		'Cookie',
		stages.find((s) => s.name === 'Bake')!.outputItem!.id,
		'each'
	);
	doughProduct = await product(
		'Dough tub',
		stages.find((s) => s.name === 'Dough')!.outputItem!.id,
		'batch'
	);
});

function orderInput(productId: string, qty: number): OrderInput {
	return {
		customer: { name: 'Jane Doe' },
		dueDate: '2026-12-13',
		fulfilment: 'pickup',
		discount: null,
		taxRateOverrideBps: null,
		lines: [{ kind: 'product', productId, qty, discount: null }]
	};
}

/** A confirmed order of 44 cookies: 2 batches. */
const order = async (productId = cookieProduct, qty = 44) =>
	(await createOrder(db, { ...orderInput(productId, qty), status: 'confirmed' }, null, NOW)).id;

const statusOf = async (id: string) => {
	const o = (await db.select().from(orders).where(eq(orders.id, id)).get())!;
	return { status: o.status, statusAuto: o.statusAuto };
};

async function make(orderId: string | null, batches: number, stopStageId = bakeStage) {
	return await saveSession(db, {
		recipeId,
		from: { kind: 'scratch', batches },
		stopStageId,
		count: stopStageId === bakeStage ? batches * 30 : batches,
		location: 'fridge',
		links: {},
		occurredAt: NOW,
		userId: null,
		orderId
	} as SaveInput);
}

describe('refreshOrderStatus', () => {
	it('a session for a confirmed order makes it Prepping', async () => {
		const o = await order();
		await make(o, 1);
		expect(await statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
	});

	it('a session without an order changes no order', async () => {
		const o = await order();
		await make(null, 2);
		expect(await statusOf(o)).toEqual({ status: 'confirmed', statusAuto: false });
	});

	it('sessions of 1 and then 1 batch to the last stage make a 2-batch order Ready', async () => {
		const o = await order();
		await make(o, 1);
		expect((await statusOf(o)).status).toBe('prepping');
		await make(o, 1);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('a session stopping at an earlier stage does not count toward Ready', async () => {
		const o = await order();
		await make(o, 2, doughStage);
		expect(await statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		expect((await orderProgress(db, o)).get(recipeId)).toBe(0);
	});

	it('an order needing only the dough is Ready once the dough is made', async () => {
		const o = await order(doughProduct, 1);
		await make(o, 1, doughStage);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('voiding a session moves an automatic Ready back to Prepping, then to Confirmed', async () => {
		const o = await order();
		const a = await make(o, 1);
		const b = await make(o, 1);
		expect((await statusOf(o)).status).toBe('ready');
		await voidSession(db, a.sessionId, 'oops', NOW + 1);
		expect(await statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		expect((await orderProgress(db, o)).get(recipeId)).toBe(1);
		await voidSession(db, b.sessionId, 'oops', NOW + 2);
		expect(await statusOf(o)).toEqual({ status: 'confirmed', statusAuto: true });
	});

	it('never moves a hand-set Ready back', async () => {
		const o = await order();
		await setStatusByHand(db, o, 'ready');
		await refreshOrderStatus(db, o, NOW);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
		const a = await make(o, 1);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
		await voidSession(db, a.sessionId, 'oops', NOW + 1);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
	});

	it('a hand-set Prepping moves forward to Ready on its own', async () => {
		const o = await order();
		await setStatusByHand(db, o, 'prepping');
		await make(o, 2);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('never changes a picked-up or cancelled order', async () => {
		for (const status of ['picked_up', 'cancelled'] as const) {
			const o = await order();
			await make(o, 1);
			await db.update(orders).set({ status, statusAuto: false }).where(eq(orders.id, o)).run();
			await make(o, 1);
			await refreshOrderStatus(db, o, NOW);
			expect(await statusOf(o)).toEqual({ status, statusAuto: false });
		}
	});

	it('a recipe with no batch size neither blocks Ready nor makes it alone', async () => {
		const icing = await saveRecipe(
			db,
			recipeDraft({
				name: 'Icing',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })]
			})
		);
		const tub = (
			await createProduct(db, {
				name: 'Icing tub',
				priceCents: 300,
				taxable: false,
				forSale: true
			})
		).id;
		const item = (await getRecipe(db, icing))!.stages[0].outputItem!.id;
		await saveProductLines(db, tub, [
			{ key: 'k', kind: 'content', itemId: item, amount: '100', unit: 'g' }
		]);
		// Only the icing: a session for it can't be saved, so a cookie session stands in.
		const alone = await order(tub, 1);
		await make(alone, 2);
		expect(await statusOf(alone)).toEqual({ status: 'prepping', statusAuto: true });
		// Icing and cookies: the cookies being covered is enough.
		const both = (
			await createOrder(
				db,
				{
					...orderInput(cookieProduct, 44),
					lines: [
						{ kind: 'product', productId: cookieProduct, qty: 44, discount: null },
						{ kind: 'product', productId: tub, qty: 1, discount: null }
					],
					status: 'confirmed'
				},
				null,
				NOW
			)
		).id;
		await make(both, 2);
		expect(await statusOf(both)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('changing the batches or the items refreshes the status', async () => {
		const o = await order();
		await make(o, 2);
		expect((await statusOf(o)).status).toBe('ready');
		await setOrderBatches(db, o, recipeId, 3);
		expect(await statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		await setOrderBatches(db, o, recipeId, null);
		expect((await statusOf(o)).status).toBe('ready');
		await updateOrder(db, o, orderInput(cookieProduct, 90), NOW);
		expect((await statusOf(o)).status).toBe('prepping');
		await updateOrder(db, o, orderInput(cookieProduct, 20), NOW);
		expect((await statusOf(o)).status).toBe('ready');
	});
});

describe('refreshOrderStatus with stock set aside', () => {
	const lineIds = async (o: string) =>
		(await getOrder(db, o, '2026-11-27'))!.lines.map((l) => l.id);

	it('moves a confirmed order to Prepping when something is set aside', async () => {
		const o = await order();
		await setAside(db, o, (await lineIds(o))[0], 10, NOW);
		expect(await statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
	});

	it('moves an order to Ready when every line is set aside, with no sessions', async () => {
		const o = await order();
		await setAside(db, o, (await lineIds(o))[0], 44, NOW);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('falls back to Confirmed when the hold is removed and there are no sessions', async () => {
		const o = await order();
		const [line] = await lineIds(o);
		await setAside(db, o, line, 44, NOW);
		expect((await statusOf(o)).status).toBe('ready');
		await setAside(db, o, line, 0, NOW);
		expect(await statusOf(o)).toEqual({ status: 'confirmed', statusAuto: true });
	});

	it('keeps a hand-set Ready when the hold is removed', async () => {
		const o = await order();
		const [line] = await lineIds(o);
		await setAside(db, o, line, 10, NOW);
		await setStatusByHand(db, o, 'ready');
		await setAside(db, o, line, 0, NOW);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
	});

	it('is Ready with part set aside and sessions covering the rest', async () => {
		const o = await order(cookieProduct, 60);
		await setAside(db, o, (await lineIds(o))[0], 30, NOW);
		expect((await statusOf(o)).status).toBe('prepping');
		await make(o, 1);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('does not block Ready on an unticked custom line with no recipe', async () => {
		const o = (
			await createOrder(
				db,
				{
					...orderInput(cookieProduct, 44),
					lines: [
						{ kind: 'product', productId: cookieProduct, qty: 44, discount: null },
						{
							kind: 'custom',
							description: 'Name piping',
							qty: 1,
							priceCents: 500,
							recipeId: null,
							taxable: false,
							discount: null
						}
					],
					status: 'confirmed'
				},
				null,
				NOW
			)
		).id;
		await make(o, 2);
		expect(await statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});
});

describe('saving a session for an order', () => {
	it('stores the order on the session and on every lot it makes', async () => {
		const o = await order();
		const r = await make(o, 1);
		expect(
			(await db.select().from(makeSessions).where(eq(makeSessions.id, r.sessionId)).get())!.orderId
		).toBe(o);
		expect(r.lotIds.length).toBeGreaterThan(0);
		for (const id of r.lotIds)
			expect((await db.select().from(lots).where(eq(lots.id, id)).get())!.orderId).toBe(o);
	});

	it('refuses an order that does not exist', async () => {
		await expect(make('nope', 1)).rejects.toThrow(ValidationError);
	});

	it('lists what was made for the order, voided ones marked', async () => {
		const o = await order();
		const a = await make(o, 1, doughStage);
		await make(o, 1);
		await make(null, 1);
		await voidSession(db, a.sessionId, 'oops', NOW + 1);
		const made = await madeForOrder(db, o);
		expect(made).toHaveLength(2);
		expect(
			made.map((m) => [m.recipeName, m.batches, m.stopStageName, m.finished, m.voided])
		).toEqual(
			expect.arrayContaining([
				['Cookies', 1, 'Dough', false, true],
				['Cookies', 1, 'Bake', true, false]
			])
		);
		expect((await getOrder(db, o, '2026-11-27'))!.status).toBe('prepping');
	});
});

describe('ingredients still to use', () => {
	it('counts only the batches still to make', async () => {
		const o = await order();
		const flourLeft = async () =>
			(await orderNeeds(db, o, { made: await orderProgress(db, o) })).ingredients.map((i) => [
				i.itemName,
				i.neededBase
			]);
		expect(await flourLeft()).toEqual([['Flour', 1000]]);
		await make(o, 1);
		expect(await flourLeft()).toEqual([['Flour', 500]]);
		// Without what is made, the full need stays (the shopping list's Confirmed orders).
		expect((await orderNeeds(db, o)).ingredients[0].neededBase).toBe(1000);
		await make(o, 1);
		expect(await flourLeft()).toEqual([]);
	});
});
