import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { orders } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem } from '../../src/lib/server/inventory/items';
import { createProduct } from '../../src/lib/server/products/products';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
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
	setAside
} from '../../src/lib/server/orders/set-aside';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft } from './recipe-fixtures';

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
