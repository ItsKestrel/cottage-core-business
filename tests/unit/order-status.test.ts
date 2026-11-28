import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { lots, makeSessions, orders } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import {
	createOrder,
	getOrder,
	setOrderBatches,
	setStatusByHand,
	updateOrder,
	type OrderInput
} from '../../src/lib/server/orders/orders';
import {
	madeForOrder,
	orderProgress,
	refreshOrderStatus
} from '../../src/lib/server/orders/status';
import { orderNeeds } from '../../src/lib/server/orders/needs';
import { setAside } from '../../src/lib/server/orders/set-aside';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: AppDb;
let recipeId: string;
let doughStage: string;
let bakeStage: string;
let cookieProduct: string;
let doughProduct: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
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
		occurredAt: NOW,
		userId: null
	});
	// Cookies: a dough stage (in batches), then a bake stage of 30 cookies a batch.
	recipeId = saveRecipe(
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
	const stages = getRecipe(db, recipeId)!.stages;
	doughStage = stages.find((s) => s.name === 'Dough')!.id;
	bakeStage = stages.find((s) => s.name === 'Bake')!.id;
	const product = (name: string, itemId: string, unit: string) => {
		const id = createProduct(db, { name, priceCents: 300, taxable: false, forSale: true }).id;
		saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount: '1', unit }]);
		return id;
	};
	cookieProduct = product('Cookie', stages.find((s) => s.name === 'Bake')!.outputItem!.id, 'each');
	doughProduct = product(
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
const order = (productId = cookieProduct, qty = 44) =>
	createOrder(db, { ...orderInput(productId, qty), status: 'confirmed' }, null, NOW).id;

const statusOf = (id: string) => {
	const o = db.select().from(orders).where(eq(orders.id, id)).get()!;
	return { status: o.status, statusAuto: o.statusAuto };
};

function make(orderId: string | null, batches: number, stopStageId = bakeStage) {
	return saveSession(db, {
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
	it('a session for a confirmed order makes it Prepping', () => {
		const o = order();
		make(o, 1);
		expect(statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
	});

	it('a session without an order changes no order', () => {
		const o = order();
		make(null, 2);
		expect(statusOf(o)).toEqual({ status: 'confirmed', statusAuto: false });
	});

	it('sessions of 1 and then 1 batch to the last stage make a 2-batch order Ready', () => {
		const o = order();
		make(o, 1);
		expect(statusOf(o).status).toBe('prepping');
		make(o, 1);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('a session stopping at an earlier stage does not count toward Ready', () => {
		const o = order();
		make(o, 2, doughStage);
		expect(statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		expect(orderProgress(db, o).get(recipeId)).toBe(0);
	});

	it('an order needing only the dough is Ready once the dough is made', () => {
		const o = order(doughProduct, 1);
		make(o, 1, doughStage);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('voiding a session moves an automatic Ready back to Prepping, then to Confirmed', () => {
		const o = order();
		const a = make(o, 1);
		const b = make(o, 1);
		expect(statusOf(o).status).toBe('ready');
		voidSession(db, a.sessionId, 'oops', NOW + 1);
		expect(statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		expect(orderProgress(db, o).get(recipeId)).toBe(1);
		voidSession(db, b.sessionId, 'oops', NOW + 2);
		expect(statusOf(o)).toEqual({ status: 'confirmed', statusAuto: true });
	});

	it('never moves a hand-set Ready back', () => {
		const o = order();
		setStatusByHand(db, o, 'ready');
		refreshOrderStatus(db, o, NOW);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
		const a = make(o, 1);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
		voidSession(db, a.sessionId, 'oops', NOW + 1);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
	});

	it('a hand-set Prepping moves forward to Ready on its own', () => {
		const o = order();
		setStatusByHand(db, o, 'prepping');
		make(o, 2);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('never changes a picked-up or cancelled order', () => {
		for (const status of ['picked_up', 'cancelled'] as const) {
			const o = order();
			make(o, 1);
			db.update(orders).set({ status, statusAuto: false }).where(eq(orders.id, o)).run();
			make(o, 1);
			refreshOrderStatus(db, o, NOW);
			expect(statusOf(o)).toEqual({ status, statusAuto: false });
		}
	});

	it('a recipe with no batch size neither blocks Ready nor makes it alone', () => {
		const icing = saveRecipe(
			db,
			recipeDraft({
				name: 'Icing',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })]
			})
		);
		const tub = createProduct(db, {
			name: 'Icing tub',
			priceCents: 300,
			taxable: false,
			forSale: true
		}).id;
		const item = getRecipe(db, icing)!.stages[0].outputItem!.id;
		saveProductLines(db, tub, [
			{ key: 'k', kind: 'content', itemId: item, amount: '100', unit: 'g' }
		]);
		// Only the icing: a session for it can't be saved, so a cookie session stands in.
		const alone = order(tub, 1);
		make(alone, 2);
		expect(statusOf(alone)).toEqual({ status: 'prepping', statusAuto: true });
		// Icing and cookies: the cookies being covered is enough.
		const both = createOrder(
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
		).id;
		make(both, 2);
		expect(statusOf(both)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('changing the batches or the items refreshes the status', () => {
		const o = order();
		make(o, 2);
		expect(statusOf(o).status).toBe('ready');
		setOrderBatches(db, o, recipeId, 3);
		expect(statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
		setOrderBatches(db, o, recipeId, null);
		expect(statusOf(o).status).toBe('ready');
		updateOrder(db, o, orderInput(cookieProduct, 90), NOW);
		expect(statusOf(o).status).toBe('prepping');
		updateOrder(db, o, orderInput(cookieProduct, 20), NOW);
		expect(statusOf(o).status).toBe('ready');
	});
});

describe('refreshOrderStatus with stock set aside', () => {
	const lineIds = (o: string) => getOrder(db, o, '2026-11-27')!.lines.map((l) => l.id);

	it('moves a confirmed order to Prepping when something is set aside', () => {
		const o = order();
		setAside(db, o, lineIds(o)[0], 10, NOW);
		expect(statusOf(o)).toEqual({ status: 'prepping', statusAuto: true });
	});

	it('moves an order to Ready when every line is set aside, with no sessions', () => {
		const o = order();
		setAside(db, o, lineIds(o)[0], 44, NOW);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('falls back to Confirmed when the hold is removed and there are no sessions', () => {
		const o = order();
		const [line] = lineIds(o);
		setAside(db, o, line, 44, NOW);
		expect(statusOf(o).status).toBe('ready');
		setAside(db, o, line, 0, NOW);
		expect(statusOf(o)).toEqual({ status: 'confirmed', statusAuto: true });
	});

	it('keeps a hand-set Ready when the hold is removed', () => {
		const o = order();
		const [line] = lineIds(o);
		setAside(db, o, line, 10, NOW);
		setStatusByHand(db, o, 'ready');
		setAside(db, o, line, 0, NOW);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: false });
	});

	it('is Ready with part set aside and sessions covering the rest', () => {
		const o = order(cookieProduct, 60);
		setAside(db, o, lineIds(o)[0], 30, NOW);
		expect(statusOf(o).status).toBe('prepping');
		make(o, 1);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});

	it('does not block Ready on an unticked custom line with no recipe', () => {
		const o = createOrder(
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
		).id;
		make(o, 2);
		expect(statusOf(o)).toEqual({ status: 'ready', statusAuto: true });
	});
});

describe('saving a session for an order', () => {
	it('stores the order on the session and on every lot it makes', () => {
		const o = order();
		const r = make(o, 1);
		expect(
			db.select().from(makeSessions).where(eq(makeSessions.id, r.sessionId)).get()!.orderId
		).toBe(o);
		expect(r.lotIds.length).toBeGreaterThan(0);
		for (const id of r.lotIds)
			expect(db.select().from(lots).where(eq(lots.id, id)).get()!.orderId).toBe(o);
	});

	it('refuses an order that does not exist', () => {
		expect(() => make('nope', 1)).toThrow(ValidationError);
	});

	it('lists what was made for the order, voided ones marked', () => {
		const o = order();
		const a = make(o, 1, doughStage);
		make(o, 1);
		make(null, 1);
		voidSession(db, a.sessionId, 'oops', NOW + 1);
		const made = madeForOrder(db, o);
		expect(made).toHaveLength(2);
		expect(
			made.map((m) => [m.recipeName, m.batches, m.stopStageName, m.finished, m.voided])
		).toEqual(
			expect.arrayContaining([
				['Cookies', 1, 'Dough', false, true],
				['Cookies', 1, 'Bake', true, false]
			])
		);
		expect(getOrder(db, o, '2026-11-27')!.status).toBe('prepping');
	});
});

describe('ingredients still to use', () => {
	it('counts only the batches still to make', () => {
		const o = order();
		const flourLeft = () =>
			orderNeeds(db, o, { made: orderProgress(db, o) }).ingredients.map((i) => [
				i.itemName,
				i.neededBase
			]);
		expect(flourLeft()).toEqual([['Flour', 1000]]);
		make(o, 1);
		expect(flourLeft()).toEqual([['Flour', 500]]);
		// Without what is made, the full need stays (the shopping list's Confirmed orders).
		expect(orderNeeds(db, o).ingredients[0].neededBase).toBe(1000);
		make(o, 1);
		expect(flourLeft()).toEqual([]);
	});
});
