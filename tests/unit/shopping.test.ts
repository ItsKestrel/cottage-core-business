import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	addPackage,
	archiveItem,
	createItem,
	getItem,
	updateItem,
	type ItemInput
} from '../../src/lib/server/inventory/items';
import { belowZeroWarnings, itemView } from '../../src/lib/server/inventory/present';
import {
	recordCount,
	recordDerivedMovement,
	recordOpening
} from '../../src/lib/server/inventory/ledger';
import {
	lowStock,
	plannedShortfalls,
	shoppingList,
	shoppingWithPlans,
	suggestPackage
} from '../../src/lib/server/inventory/shopping';
import { changeMeasure } from '../../src/lib/server/inventory/measure';
import { toBase } from '../../src/lib/units';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { createOrder, getOrder, setStatusByHand } from '../../src/lib/server/orders/orders';
import { setAside } from '../../src/lib/server/orders/set-aside';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { createEvent } from '../../src/lib/server/events/events';
import { setMenuQty } from '../../src/lib/server/events/menu';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const LB = 453.59237;
let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const flourInput: ItemInput = {
	name: 'Flour',
	kind: 'ingredient',
	dimension: 'mass',
	displayUnit: 'lb',
	minimum: 10
};
const stock = (itemId: string, lb: number) =>
	recordOpening(db, { itemId, qtyBase: lb * LB, unitCostCents: 0.1, occurredAt: 1, userId: null });

it('computes need and picks the package that minimises overbuying', () => {
	const f = createItem(db, flourInput);
	addPackage(db, f.id, { size: 25, unit: 'lb' });
	addPackage(db, f.id, { size: 5, unit: 'lb' });
	stock(f.id, 3);
	const lines = shoppingList(db);
	expect(lines).toHaveLength(1);
	expect(lines[0].neededBase / LB).toBeCloseTo(7, 5);
	expect(lines[0].suggestion).toEqual({ packageLabel: '5 lb', count: 2 });
});

it('never suggests a package still waiting for its size after a measure change', () => {
	const v = createItem(db, {
		name: 'Vanilla',
		kind: 'ingredient',
		dimension: 'volume',
		displayUnit: 'ml'
	});
	addPackage(db, v.id, { size: 500, unit: 'ml' });
	changeMeasure(db, v.id, { dimension: 'mass' }, null, Date.now());
	expect(suggestPackage(db, v.id, 400)).toBeNull();
	addPackage(db, v.id, { size: 250, unit: 'g' });
	expect(suggestPackage(db, v.id, 400)).toEqual({ packageLabel: '250 g', count: 2 });
});

it('excludes items at or above minimum, without minimum, and archived', () => {
	const at = createItem(db, { ...flourInput, name: 'At' });
	stock(at.id, 10);
	createItem(db, { ...flourInput, name: 'NoMin', minimum: null });
	const arch = createItem(db, { ...flourInput, name: 'Arch' });
	archiveItem(db, arch.id);
	expect(shoppingList(db)).toEqual([]);
});

it('treats negative on-hand as needing more', () => {
	const f = createItem(db, flourInput);
	recordCount(db, {
		occurredAt: 1,
		userId: null,
		counts: [{ itemId: f.id, actualBase: toBase(-2, 'lb', f), reason: 'test' }]
	});
	expect(shoppingList(db)[0].neededBase / LB).toBeCloseTo(12, 5);
});

it('has null suggestion without packages', () => {
	createItem(db, flourInput);
	expect(shoppingList(db)[0].suggestion).toBeNull();
});

it('orders by kind then name', () => {
	createItem(db, { ...flourInput, name: 'Bags', kind: 'packaging' });
	createItem(db, { ...flourInput, name: 'Zest' });
	createItem(db, { ...flourInput, name: 'Apple' });
	expect(shoppingList(db).map((l) => l.item.name)).toEqual(['Apple', 'Zest', 'Bags']);
});

it('treats float noise at the minimum as at the minimum, not low', () => {
	const g = createItem(db, { ...flourInput, displayUnit: 'g', minimum: 0.8 });
	for (const qty of [0.1, 0.7])
		recordOpening(db, {
			itemId: g.id,
			qtyBase: qty,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
	const item = getItem(db, g.id)!;
	expect(item.onHandBase).toBeLessThan(0.8); // 0.7999999999999999
	expect(item.isLow).toBe(false);
	expect(shoppingList(db)).toHaveLength(0);
	expect(itemView(item, 'USD').isLow).toBe(false);
});

it('does not flag float noise just below zero as negative', () => {
	const g = createItem(db, { ...flourInput, minimum: null });
	const view = itemView({ ...getItem(db, g.id)!, onHandBase: -1e-12 }, 'USD');
	expect(view.isNegative).toBe(false);
	expect(itemView({ ...getItem(db, g.id)!, onHandBase: -0.5 }, 'USD').isNegative).toBe(true);
});

it('a made item below its minimum is a make line, not a shopping line', () => {
	const m = createItem(db, {
		name: 'Cookies',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch',
		minimum: 2
	});
	expect(lowStock(db)).toMatchObject([{ item: { id: m.id }, action: 'make', neededBase: 2 }]);
	expect(shoppingList(db)).toEqual([]);
});

it('a make line links the recipe that stores the item', () => {
	const id = saveRecipe(db, recipeDraft({ stages: [stageDraft({ unit: 'batch' })] }));
	const item = getRecipe(db, id)!.stages[0].outputItem!;
	updateItem(db, item.id, {
		name: item.name,
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch',
		minimum: 1
	});
	expect(getItem(db, item.id)!.producingStageId).toBe(getRecipe(db, id)!.stages[0].id);
	expect(lowStock(db)).toMatchObject([{ item: { id: item.id }, action: 'make', recipeId: id }]);
});

describe('plannedShortfalls', () => {
	function setup() {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		recordOpening(db, {
			itemId: flour.id,
			qtyBase: 500,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
		addPackage(db, flour.id, { size: 500, unit: 'g' });
		const r = saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookies',
				yieldCount: '30',
				stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour.id, { amount: '600' })]
			})
		);
		const made = getRecipe(db, r)!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true });
		saveProductLines(db, p.id, [
			{ key: 'k', kind: 'content', itemId: made, amount: '1', unit: 'each' }
		]);
		const order = (name: string) =>
			createOrder(
				db,
				{
					customer: { name },
					dueDate: '2026-12-13',
					fulfilment: 'pickup',
					discount: null,
					taxRateOverrideBps: null,
					lines: [{ kind: 'product', productId: p.id, qty: 30, discount: null }],
					status: 'confirmed'
				},
				null,
				1
			);
		return { flour, order, recipeId: r, product: p.id };
	}

	it('sums needs per item across confirmed orders and compares once with on hand', () => {
		const { flour, order } = setup();
		order('Jane Doe');
		order('Sam Lee');
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			{
				itemId: flour.id,
				itemName: 'Flour',
				shortBase: 700,
				unitLabel: 'g',
				orders: ['#1 Jane Doe', '#2 Sam Lee'],
				events: []
			}
		]);
		expect(suggestPackage(db, flour.id, 700)).toEqual({ packageLabel: '500 g', count: 2 });
	});

	it('an untracked item an order needs is not on the shopping list', () => {
		const { flour, order } = setup();
		updateItem(db, flour.id, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			untracked: true
		});
		order('Jane Doe');
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([]);
	});

	it('adds event needs, summed with orders and compared once with on hand', () => {
		const { flour, order, product } = setup();
		order('Jane Doe');
		order('Sam Lee');
		// The orders take the first 60 cookies; the event's 30 more are one more batch, 600 g.
		const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-20' });
		setMenuQty(db, ev.id, product, 30);
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			{
				itemId: flour.id,
				itemName: 'Flour',
				shortBase: 1300,
				unitLabel: 'g',
				orders: ['#1 Jane Doe', '#2 Sam Lee'],
				events: ['Saturday Market Sun Dec 20']
			}
		]);
	});

	it('an order due before the event is not counted again for the event', () => {
		const { flour, order, product } = setup();
		order('Jane Doe');
		const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-20' });
		setMenuQty(db, ev.id, product, 30);
		// 600 g for the order and 600 g for the event, less 500 g on hand.
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			expect.objectContaining({ itemId: flour.id, shortBase: 700 })
		]);
	});

	const packaged = (productId: string, qty: number) =>
		addStockByHand(db, {
			productId,
			qty,
			unitCostCents: 100,
			frozen: false,
			occurredAt: 1,
			userId: null
		});

	it('packaged stock is not counted for both an order made from scratch and an event', () => {
		const { flour, order, product } = setup();
		packaged(product, 30);
		order('Jane Doe');
		const ev = createEvent(db, { name: 'Saturday Market', date: '2026-12-20' });
		setMenuQty(db, ev.id, product, 30);
		// 60 cookies needed, 30 packaged: one batch (600 g) to make, less 500 g on hand.
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			expect.objectContaining({ itemId: flour.id, shortBase: 100 })
		]);
	});

	it('two events do not both count the same packaged stock', () => {
		const { flour, product } = setup();
		packaged(product, 30);
		const first = createEvent(db, { name: 'Saturday Market', date: '2026-12-13' });
		const second = createEvent(db, { name: 'Sunday Fair', date: '2026-12-14' });
		setMenuQty(db, first.id, product, 30);
		setMenuQty(db, second.id, product, 30);
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			expect.objectContaining({
				itemId: flour.id,
				shortBase: 100,
				events: ['Sunday Fair Mon Dec 14']
			})
		]);
	});

	it('leaves out events before today', () => {
		const { order, product } = setup();
		order('Jane Doe');
		const ev = createEvent(db, { name: 'Last week', date: '2026-11-28' });
		setMenuQty(db, ev.id, product, 30);
		expect(plannedShortfalls(db, '2026-12-01')[0].events).toEqual([]);
	});

	it('lists an item short for an order and below its minimum once, buying enough to end at its minimum', () => {
		const { flour, order } = setup();
		order('Jane Doe');
		// 500 g on hand, the order uses 600 g, minimum 800 g: buy 900 g so 800 g is left after it.
		updateItem(db, flour.id, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			minimum: 800
		});
		let plan = shoppingWithPlans(db, '2026-12-01');
		expect(plan.lines).toEqual([]);
		expect(plan.forPlans).toEqual([
			expect.objectContaining({ itemId: flour.id, shortBase: 100, buyBase: 900, alsoMinimum: true })
		]);
		// Two orders use 1200 g: buy 1500 g.
		order('Sam Lee');
		plan = shoppingWithPlans(db, '2026-12-01');
		expect(plan.lines).toEqual([]);
		expect(plan.forPlans[0]).toMatchObject({ shortBase: 700, buyBase: 1500, alsoMinimum: true });
		expect(shoppingList(db).map((l) => l.item.id)).toEqual([flour.id]);
	});

	it('tops up to the minimum an item the orders would take below it, even if it is not low yet', () => {
		const { flour, order } = setup();
		order('Jane Doe');
		order('Sam Lee');
		// 500 g on hand, minimum 400 g (not low), orders use 1200 g: buy 700 + 400 = 1100 g.
		updateItem(db, flour.id, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			minimum: 400
		});
		const plan = shoppingWithPlans(db, '2026-12-01');
		expect(plan.lines).toEqual([]);
		expect(plan.forPlans[0]).toMatchObject({ shortBase: 700, buyBase: 1100, alsoMinimum: true });
	});

	it('buys just the shortfall for an item with no minimum', () => {
		const { order } = setup();
		order('Jane Doe');
		expect(shoppingWithPlans(db, '2026-12-01').forPlans[0]).toMatchObject({
			shortBase: 100,
			buyBase: 100,
			alsoMinimum: false
		});
	});

	it('does not add a 0 minimum to the buy line', () => {
		const { flour, order } = setup();
		order('Jane Doe');
		updateItem(db, flour.id, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			minimum: 0
		});
		expect(shoppingWithPlans(db, '2026-12-01').forPlans[0]).toMatchObject({
			buyBase: 100,
			alsoMinimum: false
		});
	});

	it('leaves out prepping orders that have a make session', () => {
		const { order, recipeId } = setup();
		const a = order('Jane Doe');
		order('Sam Lee');
		setStatusByHand(db, a.id, 'prepping');
		saveSession(db, {
			recipeId,
			from: { kind: 'scratch', batches: 1 },
			stopStageId: getRecipe(db, recipeId)!.stages[0].id,
			count: 30,
			location: 'pantry',
			links: {},
			occurredAt: 2,
			userId: null,
			orderId: a.id
		} as SaveInput);
		expect(plannedShortfalls(db, '2026-12-01').flatMap((s) => s.orders)).toEqual(['#2 Sam Lee']);
	});

	it('keeps the shortfall for what is left to make once part of a line is set aside', () => {
		const { flour, order } = setup();
		const a = order('Jane Doe');
		const lineId = getOrder(db, a.id, '2026-12-01')!.lines[0].id;
		setAside(db, a.id, lineId, 10, 2);
		expect(getOrder(db, a.id, '2026-12-01')!.status).toBe('prepping');
		// Nothing is in stock to cover the held cookies, so all 600 g are still needed: short 300 g.
		recordCount(db, {
			occurredAt: 3,
			userId: null,
			counts: [{ itemId: flour.id, actualBase: 300, reason: 'count' }]
		});
		expect(plannedShortfalls(db, '2026-12-01')).toEqual([
			expect.objectContaining({ itemId: flour.id, shortBase: 300, orders: ['#1 Jane Doe'] })
		]);
	});
});

it('an untracked item below its minimum is not low', () => {
	const f = createItem(db, { ...flourInput, untracked: true });
	stock(f.id, 3);
	expect(lowStock(db)).toEqual([]);
	expect(shoppingList(db)).toEqual([]);
});

it('an untracked item below zero gives no warning or badge', () => {
	const f = createItem(db, { ...flourInput, untracked: true });
	recordDerivedMovement(db, {
		itemId: f.id,
		type: 'make',
		qtyBase: -100,
		unitCostCents: 0,
		occurredAt: 2,
		createdBy: null
	});
	expect(getItem(db, f.id)!.onHandBase).toBe(-100);
	expect(belowZeroWarnings(db, [f.id])).toEqual([]);
	expect(itemView(getItem(db, f.id)!, 'USD').isNegative).toBe(false);
});
