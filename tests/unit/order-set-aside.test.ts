import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { orders } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createProduct } from '../../src/lib/server/products/products';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import {
	createOrder,
	getOrder,
	setStatusByHand,
	updateOrder,
	type OrderInput,
	type OrderLineInput
} from '../../src/lib/server/orders/orders';
import { cancelOrder } from '../../src/lib/server/orders/payments';
import {
	addSetAside,
	heldByProduct,
	heldFinishedByRecipe,
	lineStock,
	setAside
} from '../../src/lib/server/orders/set-aside';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: AppDb;
let cookie: string;
let brownie: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true }).id;
	brownie = createProduct(db, {
		name: 'Brownie',
		priceCents: 400,
		taxable: false,
		forSale: true
	}).id;
});

const product = (productId: string, qty: number, id?: string): OrderLineInput => ({
	kind: 'product',
	id,
	productId,
	qty,
	discount: null
});

const orderInput = (lines: OrderLineInput[]): OrderInput => ({
	customer: { name: 'Jane Doe' },
	dueDate: '2026-12-13',
	fulfilment: 'pickup',
	discount: null,
	taxRateOverrideBps: null,
	lines
});

const make = (lines: OrderLineInput[] = [product(cookie, 4)]) =>
	createOrder(db, { ...orderInput(lines), status: 'confirmed' }, null, NOW);
const lines = (id: string) => getOrder(db, id, '2026-11-27')!.lines;
const errorOf = (fn: () => void) => {
	try {
		fn();
	} catch (e) {
		return (e as ValidationError).fields;
	}
	return null;
};

function makeRecipe(): string {
	const flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	return saveRecipe(
		db,
		recipeDraft({ name: 'Cookies', yieldCount: '30', lines: [ingDraft(flour)] })
	);
}

const custom = (recipeId: string | null, qty: number, id?: string): OrderLineInput => ({
	kind: 'custom',
	id,
	description: 'Party cookies',
	qty,
	priceCents: 100,
	recipeId,
	taxable: false,
	discount: null
});

describe('set aside', () => {
	it('sets aside part of a line and sums the hold by product', () => {
		const o = make();
		setAside(db, o.id, lines(o.id)[0].id, 3, NOW);
		expect(lines(o.id)[0].setAsideQty).toBe(3);
		expect(heldByProduct(db).get(cookie)).toBe(3);
	});

	it('rejects a qty above the line, a fraction, and a closed order', () => {
		const o = make();
		const lineId = lines(o.id)[0].id;
		expect(errorOf(() => setAside(db, o.id, lineId, 5, NOW))).toEqual({
			setAside: 'Set aside 0 to 4'
		});
		expect(errorOf(() => setAside(db, o.id, lineId, 1.5, NOW))).toEqual({
			setAside: 'Set aside 0 to 4'
		});
		expect(errorOf(() => setAside(db, o.id, 'nope', 1, NOW))).toEqual({ line: 'Line not found' });
		cancelOrder(db, o.id, null, null, NOW);
		expect(errorOf(() => setAside(db, o.id, lineId, 1, NOW))).toEqual({
			setAside: 'This order is closed'
		});
	});

	it('drops the hold while cancelled and restores it on reopen', () => {
		const o = make();
		setAside(db, o.id, lines(o.id)[0].id, 3, NOW);
		cancelOrder(db, o.id, null, null, NOW);
		expect(heldByProduct(db).has(cookie)).toBe(false);
		setStatusByHand(db, o.id, 'confirmed', NOW);
		expect(heldByProduct(db).get(cookie)).toBe(3);
	});

	it('leaves out the given order when summing holds', () => {
		const a = make();
		const b = make();
		setAside(db, a.id, lines(a.id)[0].id, 2, NOW);
		setAside(db, b.id, lines(b.id)[0].id, 3, NOW);
		expect(heldByProduct(db).get(cookie)).toBe(5);
		expect(heldByProduct(db, { exceptOrderId: a.id }).get(cookie)).toBe(3);
	});

	it("keeps a kept line's hold on edit, clamps it to a smaller qty, and resets it when the product changes", () => {
		const o = make();
		const lineId = lines(o.id)[0].id;
		setAside(db, o.id, lineId, 3, NOW);
		updateOrder(db, o.id, orderInput([product(cookie, 4, lineId)]), NOW);
		expect(lines(o.id)[0].setAsideQty).toBe(3);
		updateOrder(db, o.id, orderInput([product(cookie, 2, lines(o.id)[0].id)]), NOW);
		expect(lines(o.id)[0].setAsideQty).toBe(2);
		updateOrder(db, o.id, orderInput([product(brownie, 2, lines(o.id)[0].id)]), NOW);
		expect(lines(o.id)[0].setAsideQty).toBe(0);
	});

	it("keeps a custom line's hold when its recipe is unchanged", () => {
		const recipeId = makeRecipe();
		const o = make([custom(recipeId, 3)]);
		const lineId = lines(o.id)[0].id;
		setAside(db, o.id, lineId, 1, NOW);
		updateOrder(db, o.id, orderInput([custom(recipeId, 3, lineId)]), NOW);
		expect(lines(o.id)[0].setAsideQty).toBe(1);
	});

	it('adds packs to a hold, clamped, and adds nothing to a closed order', () => {
		const o = make();
		const lineId = lines(o.id)[0].id;
		setAside(db, o.id, lineId, 3, NOW);
		expect(addSetAside(db, o.id, lineId, 5, NOW)).toEqual({ added: 1 });
		expect(lines(o.id)[0].setAsideQty).toBe(4);
		db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, o.id)).run();
		expect(addSetAside(db, o.id, lineId, 1, NOW)).toEqual({ added: 0 });
	});

	it('sums custom-line holds by recipe', () => {
		const recipeId = makeRecipe();
		const o = make([custom(recipeId, 3), custom(null, 2)]);
		const ls = lines(o.id);
		setAside(db, o.id, ls[0].id, 2, NOW);
		setAside(db, o.id, ls[1].id, 2, NOW);
		expect(heldFinishedByRecipe(db).get(recipeId)).toBe(2);
		expect(heldFinishedByRecipe(db).size).toBe(1);
	});
});

describe('lineStock', () => {
	const addStock = (productId: string, qty: number, frozen = false) =>
		addStockByHand(db, {
			productId,
			qty,
			unitCostCents: 100,
			frozen,
			occurredAt: NOW,
			userId: null
		});

	/** A recipe whose Finished stage stores cookies, with `count` of them baked. */
	function bakedCookies(count: number): { recipeId: string; itemId: string } {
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
			occurredAt: NOW - 1000,
			userId: null
		});
		const recipeId = saveRecipe(
			db,
			recipeDraft({
				name: 'Chocolate chip',
				yieldCount: '30',
				stages: [stageDraft({ key: 'bake', name: 'Bake', countLabel: 'cookies' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		const stage = getRecipe(db, recipeId)!.stages[0];
		saveSession(db, {
			recipeId,
			stopStageId: stage.id,
			from: { kind: 'scratch', batches: 1 },
			count,
			location: 'pantry',
			links: {},
			occurredAt: NOW,
			userId: null
		} as SaveInput);
		return { recipeId, itemId: stage.outputItem!.id };
	}

	it('shows product stock less what other orders hold', () => {
		addStock(cookie, 5);
		addStock(cookie, 1, true);
		const other = make();
		setAside(db, other.id, lines(other.id)[0].id, 2, NOW);
		const o = make();
		expect(lineStock(db, o.id).get(lines(o.id)[0].id)).toEqual({
			free: 4,
			stockText: 'In stock: 5 · 1 frozen · 2 held for other orders',
			packUpTo: 0
		});
	});

	it("leaves out this order's own holds, across two lines of the same product", () => {
		addStock(cookie, 5);
		const o = make([product(cookie, 4), product(cookie, 2)]);
		const [a, b] = lines(o.id);
		setAside(db, o.id, a.id, 3, NOW);
		setAside(db, o.id, b.id, 2, NOW);
		const stock = lineStock(db, o.id);
		// Each line's free count leaves room for what the order's other lines hold.
		expect(stock.get(a.id)).toMatchObject({ free: 3, stockText: 'In stock: 5' });
		expect(stock.get(b.id)).toMatchObject({ free: 2, stockText: 'In stock: 5' });
	});

	it('says how many packs finished stock makes', () => {
		const { itemId } = bakedCookies(18);
		saveProductLines(db, cookie, [
			{ key: 'c', kind: 'content', itemId, amount: '6', unit: 'each' }
		]);
		const o = make();
		expect(lineStock(db, o.id).get(lines(o.id)[0].id)!.packUpTo).toBe(3);
	});

	it('shows finished, unpackaged items for a custom line with a recipe', () => {
		const { recipeId } = bakedCookies(30);
		const o = make([custom(recipeId, 3), custom(null, 2)]);
		const [withRecipe, without] = lines(o.id);
		const stock = lineStock(db, o.id);
		expect(stock.get(withRecipe.id)).toEqual({
			free: 30,
			stockText: '30 cookies finished, not packaged',
			packUpTo: 0
		});
		expect(stock.get(without.id)).toEqual({ free: null, stockText: null, packUpTo: 0 });
		// Another order's hold on the recipe comes off.
		const other = make([custom(recipeId, 10)]);
		setAside(db, other.id, lines(other.id)[0].id, 10, NOW);
		expect(lineStock(db, o.id).get(withRecipe.id)!.stockText).toBe(
			'20 cookies finished, not packaged'
		);
	});
});
