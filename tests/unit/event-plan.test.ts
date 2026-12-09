import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { lots, orderLines, orders, products } from '../../src/lib/core/db/schema';
import { createItem } from '../../src/lib/core/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { createOrder, type OrderLineInput } from '../../src/lib/core/orders/orders';
import { setAside } from '../../src/lib/core/orders/set-aside';
import { createEvent } from '../../src/lib/core/events/events';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { setMenuQty } from '../../src/lib/core/events/menu';
import { eventPlan } from '../../src/lib/core/events/plan';
import { updateSettings } from '../../src/lib/core/settings';
import { withBack } from '../../src/lib/back-link';
import { insertLot, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const NOW = Date.UTC(2026, 11, 1, 12);
let db: CoreDb;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
});

/** A recipe making `yieldCount` cookies a batch; returns its id and its cookie item. */
async function cookies(yieldCount = 6): Promise<{ recipeId: string; cookie: string }> {
	const recipeId = await saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookies',
			yieldCount: String(yieldCount),
			stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })]
		})
	);
	const cookie = (await getRecipe(db, recipeId))!.stages.find((s) => s.outputItem)!.outputItem!.id;
	return { recipeId, cookie };
}

/** `n` finished cookies on hand, not packaged. */
const made = (cookie: string, n: number) =>
	insertLot(db, cookie, { madeBase: n, remainingBase: n, basePerBatch: 6, unitLabel: 'cookie' });

async function product(
	name: string,
	itemId: string | null,
	amount = '1',
	unit = 'each'
): Promise<string> {
	const id = (await createProduct(db, { name, priceCents: 300, taxable: false, forSale: true })).id;
	if (itemId) await saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount, unit }]);
	return id;
}

async function stock(productId: string, qty: number, frozen = false) {
	await addStockByHand(db, {
		productId,
		qty,
		unitCostCents: 100,
		frozen,
		occurredAt: NOW,
		userId: null
	});
}

const productLine = (productId: string, qty: number): OrderLineInput => ({
	kind: 'product',
	productId,
	qty,
	discount: null
});

async function order(
	name: string,
	dueDate: string,
	lines: OrderLineInput[],
	status: 'new' | 'confirmed' = 'new'
): Promise<string> {
	const id = (
		await createOrder(
			db,
			{
				customer: { name },
				dueDate,
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines
			},
			null,
			NOW
		)
	).id;
	if (status !== 'new') await db.update(orders).set({ status }).where(eq(orders.id, id)).run();
	return id;
}

async function holdAll(orderId: string) {
	const rows = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).all();
	for (const l of rows) await setAside(db, orderId, l.id, l.qty, NOW);
}

const event = async (date = '2026-12-05') => (await createEvent(db, { name: 'Market', date })).id;
const back = (eventId: string) => `/events/${eventId}?tab=plan`;

describe('eventPlan free stock', () => {
	it('orders come first: held and due-by-the-event needs come off free stock', async () => {
		const { cookie } = await cookies();
		const p = await product('Cookie', cookie);
		await stock(p, 24);
		const x = await order('Xu', '2026-12-09', [productLine(p, 6)], 'confirmed');
		await holdAll(x);
		await order('Yan', '2026-12-05', [productLine(p, 4)]);
		await order('Zed', '2026-12-06', [productLine(p, 10)]);
		const e = await event();
		await setMenuQty(db, e, p, 36);
		const [row] = (await eventPlan(db, e)).rows;
		expect(row).toMatchObject({
			productId: p,
			name: 'Cookie',
			bring: 36,
			freshFree: 14,
			frozenFree: 0,
			packagedFree: 14,
			short: 22,
			heldText: '10 held for orders'
		});
	});

	it('frozen counts after fresh is used', async () => {
		const { cookie } = await cookies();
		const p = await product('Cookie', cookie);
		await stock(p, 4);
		await stock(p, 12, true);
		await holdAll(await order('Xu', '2026-12-09', [productLine(p, 6)]));
		const e = await event();
		await setMenuQty(db, e, p, 20);
		const plan = await eventPlan(db, e);
		expect(plan.rows[0]).toMatchObject({ freshFree: 0, frozenFree: 10, packagedFree: 10 });
		expect(plan.anyFrozenCounted).toBe(true);
	});

	it('a picked-up or cancelled order stops counting', async () => {
		const { cookie } = await cookies();
		const p = await product('Cookie', cookie);
		await stock(p, 24);
		const held = await order('Xu', '2026-12-09', [productLine(p, 6)]);
		await holdAll(held);
		const due = await order('Yan', '2026-12-04', [productLine(p, 4)]);
		const e = await event();
		await setMenuQty(db, e, p, 30);
		expect((await eventPlan(db, e)).rows[0].packagedFree).toBe(14);
		await db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, held)).run();
		expect((await eventPlan(db, e)).rows[0]).toMatchObject({
			packagedFree: 20,
			heldText: '4 held for #2 Yan'
		});
		await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, due)).run();
		expect((await eventPlan(db, e)).rows[0]).toMatchObject({ packagedFree: 24, heldText: null });
	});

	it('one order holding shows its title', async () => {
		const { cookie } = await cookies();
		const p = await product('Cookie', cookie);
		await stock(p, 24);
		const o = await order('Lee', '2026-12-20', [productLine(p, 6)]);
		await db.update(orders).set({ number: 16 }).where(eq(orders.id, o)).run();
		await holdAll(o);
		const e = await event();
		await setMenuQty(db, e, p, 10);
		expect((await eventPlan(db, e)).rows[0].heldText).toBe('6 held for #16 Lee');
	});
});

describe('eventPlan what to make', () => {
	it('package when made covers the shortfall, package and make when it covers part', async () => {
		const { recipeId, cookie } = await cookies(6);
		const p = await product('Cookie', cookie);
		const lot = await made(cookie, 24);
		const e = await event();
		await setMenuQty(db, e, p, 18);
		let plan = await eventPlan(db, e);
		expect(plan.rows[0]).toMatchObject({ madeFree: 24, short: 18 });
		expect(plan.toMake).toEqual([
			{
				productId: p,
				name: 'Cookie',
				short: 18,
				pack: {
					packs: 18,
					href: withBack(`/package?product=${p}&packs=18`, back(e))
				},
				make: null,
				text: '18 short · about 24 made, not packaged'
			}
		]);

		await db.update(lots).set({ remainingBase: 10 }).where(eq(lots.id, lot)).run();
		plan = await eventPlan(db, e);
		expect(plan.rows[0].madeFree).toBe(10);
		expect(plan.toMake[0].pack).toEqual({
			packs: 10,
			href: withBack(`/package?product=${p}&packs=10`, back(e))
		});
		expect(plan.toMake[0].make).toEqual({
			recipeId,
			recipeName: 'Sugar cookies',
			batches: 2,
			packsPerBatch: 6,
			href: withBack(`/make/${recipeId}/session?from=scratch&batches=2`, back(e))
		});
		expect(plan.toMake[0].text).toBe('18 short · about 10 made, not packaged');
	});

	it('make rounds batches up and says what a batch makes', async () => {
		const { recipeId, cookie } = await cookies(6);
		const p = await product('Cookie', cookie);
		const e = await event();
		await setMenuQty(db, e, p, 12);
		const plan = await eventPlan(db, e);
		expect(plan.rows[0].madeFree).toBeNull();
		expect(plan.toMake[0]).toMatchObject({
			short: 12,
			pack: null,
			make: { recipeId, batches: 2, packsPerBatch: 6 },
			text: '12 short · none made · recipe makes 6'
		});
	});

	it('no recipe → no button', async () => {
		// Contents are always made items: this one has no recipe that makes it.
		const jar = (
			await createItem(db, {
				name: 'Jam',
				kind: 'made',
				dimension: 'count',
				displayUnit: 'each'
			})
		).id;
		const noRecipe = await product('Jam', jar);
		const empty = await product('Gift card', null);
		const e = await event();
		await setMenuQty(db, e, noRecipe, 3);
		await setMenuQty(db, e, empty, 2);
		const plan = await eventPlan(db, e);
		expect(plan.rows.map((r) => r.madeFree)).toEqual([null, null]);
		for (const t of plan.toMake)
			expect(t).toMatchObject({ pack: null, make: null, text: 'No recipe makes this' });
		expect(plan.toMake).toHaveLength(2);
	});

	it('a recipe whose amount cannot be worked out says so, with no button', async () => {
		const icing = await saveRecipe(
			db,
			recipeDraft({
				name: 'Royal icing',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })]
			})
		);
		const tubItem = (await getRecipe(db, icing))!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const tub = await product('Icing tub', tubItem, '100', 'g');
		const e = await event();
		await setMenuQty(db, e, tub, 4);
		expect((await eventPlan(db, e)).toMake[0]).toMatchObject({
			short: 4,
			pack: null,
			make: null,
			text: "4 short · amount can't be worked out yet"
		});
	});

	it('a pack that needs more than one batch still says how many batches', async () => {
		const { recipeId, cookie } = await cookies(6);
		const p = await product('Big box', cookie, '8');
		const e = await event();
		await setMenuQty(db, e, p, 3);
		expect((await eventPlan(db, e)).toMake[0]).toMatchObject({
			short: 3,
			pack: null,
			make: { recipeId, batches: 4, packsPerBatch: null },
			text: '3 short · none made'
		});
	});

	it('an archived or not-for-sale product stays on the menu but is not asked to be made', async () => {
		const { cookie } = await cookies(6);
		const gone = await product('Old cookie', cookie);
		const hidden = await product('Staff cookie', cookie);
		const live = await product('Cookie', cookie);
		const e = await event();
		await setMenuQty(db, e, gone, 4);
		await setMenuQty(db, e, hidden, 3);
		await setMenuQty(db, e, live, 2);
		await archiveProduct(db, gone);
		// Taken off sale after it was put on the menu.
		await db.update(products).set({ forSale: false }).where(eq(products.id, hidden)).run();
		const plan = await eventPlan(db, e);
		expect(plan.rows.map((r) => [r.name, r.short])).toEqual([
			['Old cookie', 4],
			['Staff cookie', 3],
			['Cookie', 2]
		]);
		expect(plan.toMake.map((t) => t.name)).toEqual(['Cookie']);
		expect(plan).toMatchObject({ productCount: 3, itemCount: 9, readyCount: 0 });
	});

	it('custom-line holds come off made, not packaged', async () => {
		const { recipeId, cookie } = await cookies(6);
		const p = await product('Cookie', cookie);
		await made(cookie, 24);
		const o = await order('Ann', '2026-12-20', [
			{
				kind: 'custom',
				description: 'Loose cookies',
				qty: 12,
				priceCents: 100,
				recipeId,
				taxable: false,
				discount: null
			}
		]);
		await holdAll(o);
		const e = await event();
		await setMenuQty(db, e, p, 30);
		const [row] = (await eventPlan(db, e)).rows;
		expect(row).toMatchObject({ madeFree: 12, packagedFree: 0, heldText: null });
	});
});

describe('eventPlan counts', () => {
	it('counts skip zero and include archived rows', async () => {
		const { cookie } = await cookies();
		const a = await product('A', cookie);
		const b = await product('B', cookie);
		const c = await product('C', cookie);
		await stock(a, 5);
		const e = await event();
		await setMenuQty(db, e, a, 5);
		await setMenuQty(db, e, b, 7);
		await setMenuQty(db, e, c, 3);
		await setMenuQty(db, e, c, 0);
		await archiveProduct(db, b);
		const plan = await eventPlan(db, e);
		expect(plan.rows.map((r) => [r.name, r.archived, r.short])).toEqual([
			['A', false, 0],
			['B', true, 7]
		]);
		expect(plan.toMake).toEqual([]);
		expect(plan).toMatchObject({
			productCount: 2,
			itemCount: 12,
			readyCount: 1,
			anyFrozenCounted: false,
			canCopy: false
		});
	});
});

describe('eventPlan last time', () => {
	it('shows what sold at the last same-name event with sales, and lets it copy', async () => {
		const { cookie } = await cookies();
		const p = await product('Cookie', cookie);
		const q = await product('Brownie', cookie);
		const last = (await createEvent(db, { name: 'market', date: '2026-11-28' })).id;
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.UTC(2026, 10, 28, 12),
			eventId: last,
			paymentTypeId: (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p, qty: 9, discount: null }],
			userId: null
		});
		const e = await event();
		await setMenuQty(db, e, p, 10);
		await setMenuQty(db, e, q, 4);
		const plan = await eventPlan(db, e);
		expect(plan.rows.map((r) => r.soldLast)).toEqual([9, null]);
		expect(plan.canCopy).toBe(true);
	});
});
