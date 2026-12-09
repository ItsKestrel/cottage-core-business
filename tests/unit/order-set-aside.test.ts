import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { orders } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createProduct } from '../../src/lib/core/products/products';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import {
	createOrder,
	getOrder,
	setStatusByHand,
	updateOrder,
	type OrderInput,
	type OrderLineInput
} from '../../src/lib/core/orders/orders';
import { cancelOrder } from '../../src/lib/core/orders/payments';
import {
	addSetAside,
	heldByProduct,
	heldFinishedByRecipe,
	lineStock,
	setAside
} from '../../src/lib/core/orders/set-aside';
import { updateSettings } from '../../src/lib/core/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 10, 27, 12);
let db: CoreDb;
let cookie: string;
let brownie: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	cookie = (
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true })
	).id;
	brownie = (
		await createProduct(db, {
			name: 'Brownie',
			priceCents: 400,
			taxable: false,
			forSale: true
		})
	).id;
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

const make = async (lines: OrderLineInput[] = [product(cookie, 4)]) =>
	await createOrder(db, { ...orderInput(lines), status: 'confirmed' }, null, NOW);
const lines = async (id: string) => (await getOrder(db, id, '2026-11-27'))!.lines;
const errorOf = async (fn: () => unknown) => {
	try {
		await fn();
	} catch (e) {
		return (e as ValidationError).fields;
	}
	return null;
};

async function makeRecipe(): Promise<string> {
	const flour = (
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		})
	).id;
	return await saveRecipe(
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
	it('sets aside part of a line and sums the hold by product', async () => {
		const o = await make();
		await setAside(db, o.id, (await lines(o.id))[0].id, 3, NOW);
		expect((await lines(o.id))[0].setAsideQty).toBe(3);
		expect((await heldByProduct(db)).get(cookie)).toBe(3);
	});

	it('rejects a qty above the line, a fraction, and a closed order', async () => {
		const o = await make();
		const lineId = (await lines(o.id))[0].id;
		expect(await errorOf(() => setAside(db, o.id, lineId, 5, NOW))).toEqual({
			setAside: 'Set aside 0 to 4'
		});
		expect(await errorOf(() => setAside(db, o.id, lineId, 1.5, NOW))).toEqual({
			setAside: 'Set aside 0 to 4'
		});
		expect(await errorOf(() => setAside(db, o.id, 'nope', 1, NOW))).toEqual({
			line: 'Line not found'
		});
		await cancelOrder(db, o.id, null, null, NOW);
		expect(await errorOf(() => setAside(db, o.id, lineId, 1, NOW))).toEqual({
			setAside: 'This order is closed'
		});
	});

	it('drops the hold while cancelled and restores it on reopen', async () => {
		const o = await make();
		await setAside(db, o.id, (await lines(o.id))[0].id, 3, NOW);
		await cancelOrder(db, o.id, null, null, NOW);
		expect((await heldByProduct(db)).has(cookie)).toBe(false);
		await setStatusByHand(db, o.id, 'confirmed', NOW);
		expect((await heldByProduct(db)).get(cookie)).toBe(3);
	});

	it('leaves out the given order when summing holds', async () => {
		const a = await make();
		const b = await make();
		await setAside(db, a.id, (await lines(a.id))[0].id, 2, NOW);
		await setAside(db, b.id, (await lines(b.id))[0].id, 3, NOW);
		expect((await heldByProduct(db)).get(cookie)).toBe(5);
		expect((await heldByProduct(db, { exceptOrderId: a.id })).get(cookie)).toBe(3);
	});

	it("keeps a kept line's hold on edit, clamps it to a smaller qty, and resets it when the product changes", async () => {
		const o = await make();
		const lineId = (await lines(o.id))[0].id;
		await setAside(db, o.id, lineId, 3, NOW);
		await updateOrder(db, o.id, orderInput([product(cookie, 4, lineId)]), NOW);
		expect((await lines(o.id))[0].setAsideQty).toBe(3);
		await updateOrder(db, o.id, orderInput([product(cookie, 2, (await lines(o.id))[0].id)]), NOW);
		expect((await lines(o.id))[0].setAsideQty).toBe(2);
		await updateOrder(db, o.id, orderInput([product(brownie, 2, (await lines(o.id))[0].id)]), NOW);
		expect((await lines(o.id))[0].setAsideQty).toBe(0);
	});

	it("keeps a custom line's hold when its recipe is unchanged", async () => {
		const recipeId = await makeRecipe();
		const o = await make([custom(recipeId, 3)]);
		const lineId = (await lines(o.id))[0].id;
		await setAside(db, o.id, lineId, 1, NOW);
		await updateOrder(db, o.id, orderInput([custom(recipeId, 3, lineId)]), NOW);
		expect((await lines(o.id))[0].setAsideQty).toBe(1);
	});

	it('adds packs to a hold, clamped, and adds nothing to a closed order', async () => {
		const o = await make();
		const lineId = (await lines(o.id))[0].id;
		await setAside(db, o.id, lineId, 3, NOW);
		expect(await addSetAside(db, o.id, lineId, 5, NOW)).toEqual({ added: 1 });
		expect((await lines(o.id))[0].setAsideQty).toBe(4);
		await db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, o.id)).run();
		expect(await addSetAside(db, o.id, lineId, 1, NOW)).toEqual({ added: 0 });
	});

	it('sums custom-line holds by recipe', async () => {
		const recipeId = await makeRecipe();
		const o = await make([custom(recipeId, 3), custom(null, 2)]);
		const ls = await lines(o.id);
		await setAside(db, o.id, ls[0].id, 2, NOW);
		await setAside(db, o.id, ls[1].id, 2, NOW);
		expect((await heldFinishedByRecipe(db)).get(recipeId)).toBe(2);
		expect((await heldFinishedByRecipe(db)).size).toBe(1);
	});
});

describe('lineStock', () => {
	const addStock = async (productId: string, qty: number, frozen = false) =>
		await addStockByHand(db, {
			productId,
			qty,
			unitCostCents: 100,
			frozen,
			occurredAt: NOW,
			userId: null
		});

	/** A recipe whose Finished stage stores cookies, with `count` of them baked. */
	async function bakedCookies(count: number): Promise<{ recipeId: string; itemId: string }> {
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
			occurredAt: NOW - 1000,
			userId: null
		});
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Chocolate chip',
				yieldCount: '30',
				stages: [stageDraft({ key: 'bake', name: 'Bake', countLabel: 'cookies' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		const stage = (await getRecipe(db, recipeId))!.stages[0];
		await saveSession(db, {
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

	it('shows product stock less what other orders hold', async () => {
		await addStock(cookie, 5);
		await addStock(cookie, 1, true);
		const other = await make();
		await setAside(db, other.id, (await lines(other.id))[0].id, 2, NOW);
		const o = await make();
		expect((await lineStock(db, o.id)).get((await lines(o.id))[0].id)).toEqual({
			free: 4,
			stockText: 'In stock: 5 · 1 frozen · 2 held for other orders',
			packUpTo: 0
		});
	});

	it("leaves out this order's own holds, across two lines of the same product", async () => {
		await addStock(cookie, 5);
		const o = await make([product(cookie, 4), product(cookie, 2)]);
		const [a, b] = await lines(o.id);
		await setAside(db, o.id, a.id, 3, NOW);
		await setAside(db, o.id, b.id, 2, NOW);
		const stock = await lineStock(db, o.id);
		// Each line's free count leaves room for what the order's other lines hold.
		expect(stock.get(a.id)).toMatchObject({ free: 3, stockText: 'In stock: 5' });
		expect(stock.get(b.id)).toMatchObject({ free: 2, stockText: 'In stock: 5' });
	});

	it('says how many packs finished stock makes', async () => {
		const { itemId } = await bakedCookies(18);
		await saveProductLines(db, cookie, [
			{ key: 'c', kind: 'content', itemId, amount: '6', unit: 'each' }
		]);
		const o = await make();
		expect((await lineStock(db, o.id)).get((await lines(o.id))[0].id)!.packUpTo).toBe(3);
	});

	it('shows finished, unpackaged items for a custom line with a recipe', async () => {
		const { recipeId } = await bakedCookies(30);
		const o = await make([custom(recipeId, 3), custom(null, 2)]);
		const [withRecipe, without] = await lines(o.id);
		const stock = await lineStock(db, o.id);
		expect(stock.get(withRecipe.id)).toEqual({
			free: 30,
			stockText: '30 cookies finished, not packaged',
			packUpTo: 0
		});
		expect(stock.get(without.id)).toEqual({ free: null, stockText: null, packUpTo: 0 });
		// Another order's hold on the recipe comes off.
		const other = await make([custom(recipeId, 10)]);
		await setAside(db, other.id, (await lines(other.id))[0].id, 10, NOW);
		expect((await lineStock(db, o.id)).get(withRecipe.id)!.stockText).toBe(
			'20 cookies finished, not packaged'
		);
	});
});
