import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { lots, orderLines, orders, products } from '../../src/lib/server/db/schema';
import { createItem } from '../../src/lib/server/inventory/items';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { archiveProduct, createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { createOrder, type OrderLineInput } from '../../src/lib/server/orders/orders';
import { setAside } from '../../src/lib/server/orders/set-aside';
import { createEvent } from '../../src/lib/server/events/events';
import { recordSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { setMenuQty } from '../../src/lib/server/events/menu';
import { eventPlan } from '../../src/lib/server/events/plan';
import { updateSettings } from '../../src/lib/server/settings';
import { withBack } from '../../src/lib/back-link';
import { insertLot, recipeDraft, stageDraft } from './recipe-fixtures';

const NOW = Date.UTC(2026, 11, 1, 12);
let db: AppDb;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
});

/** A recipe making `yieldCount` cookies a batch; returns its id and its cookie item. */
function cookies(yieldCount = 6): { recipeId: string; cookie: string } {
	const recipeId = saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookies',
			yieldCount: String(yieldCount),
			stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })]
		})
	);
	const cookie = getRecipe(db, recipeId)!.stages.find((s) => s.outputItem)!.outputItem!.id;
	return { recipeId, cookie };
}

/** `n` finished cookies on hand, not packaged. */
const made = (cookie: string, n: number) =>
	insertLot(db, cookie, { madeBase: n, remainingBase: n, basePerBatch: 6, unitLabel: 'cookie' });

function product(name: string, itemId: string | null, amount = '1', unit = 'each'): string {
	const id = createProduct(db, { name, priceCents: 300, taxable: false, forSale: true }).id;
	if (itemId) saveProductLines(db, id, [{ key: 'k', kind: 'content', itemId, amount, unit }]);
	return id;
}

function stock(productId: string, qty: number, frozen = false) {
	addStockByHand(db, {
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

function order(
	name: string,
	dueDate: string,
	lines: OrderLineInput[],
	status: 'new' | 'confirmed' = 'new'
): string {
	const id = createOrder(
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
	).id;
	if (status !== 'new') db.update(orders).set({ status }).where(eq(orders.id, id)).run();
	return id;
}

function holdAll(orderId: string) {
	const rows = db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).all();
	for (const l of rows) setAside(db, orderId, l.id, l.qty, NOW);
}

const event = (date = '2026-12-05') => createEvent(db, { name: 'Market', date }).id;
const back = (eventId: string) => `/events/${eventId}?tab=plan`;

describe('eventPlan free stock', () => {
	it('orders come first: held and due-by-the-event needs come off free stock', () => {
		const { cookie } = cookies();
		const p = product('Cookie', cookie);
		stock(p, 24);
		const x = order('Xu', '2026-12-09', [productLine(p, 6)], 'confirmed');
		holdAll(x);
		order('Yan', '2026-12-05', [productLine(p, 4)]);
		order('Zed', '2026-12-06', [productLine(p, 10)]);
		const e = event();
		setMenuQty(db, e, p, 36);
		const [row] = eventPlan(db, e).rows;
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

	it('frozen counts after fresh is used', () => {
		const { cookie } = cookies();
		const p = product('Cookie', cookie);
		stock(p, 4);
		stock(p, 12, true);
		holdAll(order('Xu', '2026-12-09', [productLine(p, 6)]));
		const e = event();
		setMenuQty(db, e, p, 20);
		const plan = eventPlan(db, e);
		expect(plan.rows[0]).toMatchObject({ freshFree: 0, frozenFree: 10, packagedFree: 10 });
		expect(plan.anyFrozenCounted).toBe(true);
	});

	it('a picked-up or cancelled order stops counting', () => {
		const { cookie } = cookies();
		const p = product('Cookie', cookie);
		stock(p, 24);
		const held = order('Xu', '2026-12-09', [productLine(p, 6)]);
		holdAll(held);
		const due = order('Yan', '2026-12-04', [productLine(p, 4)]);
		const e = event();
		setMenuQty(db, e, p, 30);
		expect(eventPlan(db, e).rows[0].packagedFree).toBe(14);
		db.update(orders).set({ status: 'picked_up' }).where(eq(orders.id, held)).run();
		expect(eventPlan(db, e).rows[0]).toMatchObject({
			packagedFree: 20,
			heldText: '4 held for #2 Yan'
		});
		db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, due)).run();
		expect(eventPlan(db, e).rows[0]).toMatchObject({ packagedFree: 24, heldText: null });
	});

	it('one order holding shows its title', () => {
		const { cookie } = cookies();
		const p = product('Cookie', cookie);
		stock(p, 24);
		const o = order('Lee', '2026-12-20', [productLine(p, 6)]);
		db.update(orders).set({ number: 16 }).where(eq(orders.id, o)).run();
		holdAll(o);
		const e = event();
		setMenuQty(db, e, p, 10);
		expect(eventPlan(db, e).rows[0].heldText).toBe('6 held for #16 Lee');
	});
});

describe('eventPlan what to make', () => {
	it('package when made covers the shortfall, package and make when it covers part', () => {
		const { recipeId, cookie } = cookies(6);
		const p = product('Cookie', cookie);
		const lot = made(cookie, 24);
		const e = event();
		setMenuQty(db, e, p, 18);
		let plan = eventPlan(db, e);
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

		db.update(lots).set({ remainingBase: 10 }).where(eq(lots.id, lot)).run();
		plan = eventPlan(db, e);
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

	it('make rounds batches up and says what a batch makes', () => {
		const { recipeId, cookie } = cookies(6);
		const p = product('Cookie', cookie);
		const e = event();
		setMenuQty(db, e, p, 12);
		const plan = eventPlan(db, e);
		expect(plan.rows[0].madeFree).toBeNull();
		expect(plan.toMake[0]).toMatchObject({
			short: 12,
			pack: null,
			make: { recipeId, batches: 2, packsPerBatch: 6 },
			text: '12 short · none made · recipe makes 6'
		});
	});

	it('no recipe → no button', () => {
		// Contents are always made items: this one has no recipe that makes it.
		const jar = createItem(db, {
			name: 'Jam',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each'
		}).id;
		const noRecipe = product('Jam', jar);
		const empty = product('Gift card', null);
		const e = event();
		setMenuQty(db, e, noRecipe, 3);
		setMenuQty(db, e, empty, 2);
		const plan = eventPlan(db, e);
		expect(plan.rows.map((r) => r.madeFree)).toEqual([null, null]);
		for (const t of plan.toMake)
			expect(t).toMatchObject({ pack: null, make: null, text: 'No recipe makes this' });
		expect(plan.toMake).toHaveLength(2);
	});

	it('a recipe whose amount cannot be worked out says so, with no button', () => {
		const icing = saveRecipe(
			db,
			recipeDraft({
				name: 'Royal icing',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })]
			})
		);
		const tubItem = getRecipe(db, icing)!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const tub = product('Icing tub', tubItem, '100', 'g');
		const e = event();
		setMenuQty(db, e, tub, 4);
		expect(eventPlan(db, e).toMake[0]).toMatchObject({
			short: 4,
			pack: null,
			make: null,
			text: "4 short · amount can't be worked out yet"
		});
	});

	it('a pack that needs more than one batch still says how many batches', () => {
		const { recipeId, cookie } = cookies(6);
		const p = product('Big box', cookie, '8');
		const e = event();
		setMenuQty(db, e, p, 3);
		expect(eventPlan(db, e).toMake[0]).toMatchObject({
			short: 3,
			pack: null,
			make: { recipeId, batches: 4, packsPerBatch: null },
			text: '3 short · none made'
		});
	});

	it('an archived or not-for-sale product stays on the menu but is not asked to be made', () => {
		const { cookie } = cookies(6);
		const gone = product('Old cookie', cookie);
		const hidden = product('Staff cookie', cookie);
		const live = product('Cookie', cookie);
		const e = event();
		setMenuQty(db, e, gone, 4);
		setMenuQty(db, e, hidden, 3);
		setMenuQty(db, e, live, 2);
		archiveProduct(db, gone);
		// Taken off sale after it was put on the menu.
		db.update(products).set({ forSale: false }).where(eq(products.id, hidden)).run();
		const plan = eventPlan(db, e);
		expect(plan.rows.map((r) => [r.name, r.short])).toEqual([
			['Old cookie', 4],
			['Staff cookie', 3],
			['Cookie', 2]
		]);
		expect(plan.toMake.map((t) => t.name)).toEqual(['Cookie']);
		expect(plan).toMatchObject({ productCount: 3, itemCount: 9, readyCount: 0 });
	});

	it('custom-line holds come off made, not packaged', () => {
		const { recipeId, cookie } = cookies(6);
		const p = product('Cookie', cookie);
		made(cookie, 24);
		const o = order('Ann', '2026-12-20', [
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
		holdAll(o);
		const e = event();
		setMenuQty(db, e, p, 30);
		const [row] = eventPlan(db, e).rows;
		expect(row).toMatchObject({ madeFree: 12, packagedFree: 0, heldText: null });
	});
});

describe('eventPlan counts', () => {
	it('counts skip zero and include archived rows', () => {
		const { cookie } = cookies();
		const a = product('A', cookie);
		const b = product('B', cookie);
		const c = product('C', cookie);
		stock(a, 5);
		const e = event();
		setMenuQty(db, e, a, 5);
		setMenuQty(db, e, b, 7);
		setMenuQty(db, e, c, 3);
		setMenuQty(db, e, c, 0);
		archiveProduct(db, b);
		const plan = eventPlan(db, e);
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
	it('shows what sold at the last same-name event with sales, and lets it copy', () => {
		const { cookie } = cookies();
		const p = product('Cookie', cookie);
		const q = product('Brownie', cookie);
		const last = createEvent(db, { name: 'market', date: '2026-11-28' }).id;
		recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: Date.UTC(2026, 10, 28, 12),
			eventId: last,
			paymentTypeId: listPaymentTypes(db).find((t) => t.label === 'Card')!.id,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p, qty: 9, discount: null }],
			userId: null
		});
		const e = event();
		setMenuQty(db, e, p, 10);
		setMenuQty(db, e, q, 4);
		const plan = eventPlan(db, e);
		expect(plan.rows.map((r) => r.soldLast)).toEqual([9, null]);
		expect(plan.canCopy).toBe(true);
	});
});
