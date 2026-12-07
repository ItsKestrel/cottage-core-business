import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { orderLines, orders } from '../../src/lib/server/db/schema';
import { updateSettings } from '../../src/lib/server/settings';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { createOrder, type OrderLineInput } from '../../src/lib/server/orders/orders';
import { pickUpOrder } from '../../src/lib/server/orders/pickup';
import { cancelOrder, recordPayment } from '../../src/lib/server/orders/payments';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense } from '../../src/lib/server/expenses/expenses';
import { orderProfit, ordersInRange } from '../../src/lib/server/reports/orders';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

let db: AppDb;
let dir: string;
let card: string;

beforeEach(() => {
	db = openDb(':memory:');
	dir = mkdtempSync(join(tmpdir(), 'ord-'));
	updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = listPaymentTypes(db).find((t) => t.label === 'Card')!.id;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const line = (cents: number): Extract<OrderLineInput, { kind: 'custom' }> => ({
	kind: 'custom' as const,
	description: 'Cake',
	qty: 1,
	priceCents: cents,
	recipeId: null,
	taxable: true,
	discount: null
});

const order = (lines: OrderLineInput[] = [line(2500)]) =>
	createOrder(
		db,
		{
			customer: { name: 'Jane Doe' },
			dueDate: '2026-11-25',
			fulfilment: 'pickup',
			discount: null,
			taxRateOverrideBps: null,
			lines,
			status: 'confirmed'
		},
		null,
		NOON('2026-11-18')
	);

const pay = (
	orderId: string,
	kind: 'deposit' | 'payment' | 'refund',
	amountCents: number,
	paidOn: string
) =>
	recordPayment(db, {
		orderId,
		kind,
		amountCents,
		paymentTypeId: card,
		paidOn,
		userId: null,
		now: NOON('2026-11-30')
	});

const expense = (orderId: string, amountCents: number) =>
	recordExpense(
		db,
		{
			spentOn: '2026-11-24',
			amountCents,
			categoryId: listExpenseCategories(db, { includeArchived: true }).find(
				(c) => c.name === 'Ingredients'
			)!.id,
			payee: 'Shop',
			lines: [],
			userId: null,
			orderId
		},
		{ timeZone: 'UTC', now: NOON('2026-11-28'), receiptsDir: dir }
	);

describe('orderProfit', () => {
	it('final profit after pickup', () => {
		const o = order();
		pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		db.update(orders).set({ costCents: 900 }).where(eq(orders.id, o.id)).run();
		expense(o.id, 200);
		expect(orderProfit(db, o.id)).toMatchObject({
			kind: 'final',
			salesCents: 2500,
			refundsCents: 0,
			cogsCents: 900,
			expensesCents: 200,
			profitCents: 1400
		});
	});

	it('a refund after pickup lowers order profit', () => {
		const o = order();
		pay(o.id, 'payment', 2500, '2026-11-25');
		pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		pay(o.id, 'refund', 500, '2026-11-26');
		expect(orderProfit(db, o.id)).toMatchObject({
			refundsCents: -500,
			profitCents: 2000
		});
	});

	it('estimate before pickup uses current product cost', () => {
		const p = createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true });
		addStockByHand(db, {
			productId: p.id,
			qty: 10,
			unitCostCents: 150,
			frozen: false,
			occurredAt: 1,
			userId: null
		});
		const o = order([
			{ kind: 'product', productId: p.id, qty: 2, priceCents: 300, discount: null }
		]);
		expect(orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			salesCents: 600,
			cogsCents: 300,
			profitCents: 300,
			costsMissing: false
		});
	});

	it('a custom line with no recipe costs nothing and flags missing costs', () => {
		const o = order();
		expect(orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			cogsCents: 0,
			costsMissing: true,
			missingItems: ['Cake']
		});
	});

	it('a custom line with no recipe uses its rough cost', () => {
		const o = order([{ ...line(2500), qty: 2, roughCostCents: 900 }]);
		expect(orderProfit(db, o.id)).toMatchObject({
			cogsCents: 1800,
			costsMissing: false,
			missingItems: []
		});
	});

	it('a custom line with a recipe ignores and clears any rough cost', () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		recordOpening(db, {
			itemId: flour.id,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
		const r = saveRecipe(
			db,
			recipeDraft({ name: 'Cake', yieldCount: '1', lines: [ingDraft(flour.id, { amount: '300' })] })
		);
		const o = order([{ ...line(2500), recipeId: r, roughCostCents: 900 }]);
		expect(orderProfit(db, o.id)!.cogsCents).toBe(300);
		expect(db.select().from(orderLines).all()[0].roughCostCents).toBeNull();
	});

	/** A product holding one item from a recipe costing 600¢ per item (Flour at 1¢/g, 600 g). */
	function cheesecake(): string {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		recordOpening(db, {
			itemId: flour.id,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
		const r = saveRecipe(
			db,
			recipeDraft({
				name: 'Lemon cheesecake',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'count', countLabel: 'cheesecake' })],
				lines: [ingDraft(flour.id, { amount: '600' })]
			})
		);
		const made = getRecipe(db, r)!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = createProduct(db, {
			name: 'Lemon cheesecake',
			priceCents: 4000,
			taxable: false,
			forSale: true
		});
		saveProductLines(db, p.id, [
			{ key: 'k', kind: 'content', itemId: made, amount: '1', unit: 'each' }
		]);
		return p.id;
	}

	it('costs a made-to-order product from its contents when it has no packaged stock', () => {
		const pid = cheesecake();
		const o = order([
			{ kind: 'product', productId: pid, qty: 2, priceCents: 4000, discount: null }
		]);
		expect(orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			cogsCents: 1200,
			costsMissing: false,
			missingItems: []
		});
	});

	it('falls back to contents cost when the stock average is 0', () => {
		const pid = cheesecake();
		addStockByHand(db, {
			productId: pid,
			qty: 1,
			unitCostCents: 0,
			frozen: false,
			occurredAt: 1,
			userId: null
		});
		const o = order([
			{ kind: 'product', productId: pid, qty: 2, priceCents: 4000, discount: null }
		]);
		expect(orderProfit(db, o.id)).toMatchObject({ cogsCents: 1200, costsMissing: false });
	});

	it('names the lines with no cost', () => {
		const box = createProduct(db, {
			name: 'Plain box',
			priceCents: 500,
			taxable: false,
			forSale: true
		});
		const o = order([
			{ kind: 'product', productId: box.id, qty: 1, priceCents: 500, discount: null },
			line(2500)
		]);
		expect(orderProfit(db, o.id)).toMatchObject({
			costsMissing: true,
			missingItems: ['Plain box', 'Cake']
		});
	});

	it('cancelled gives null', () => {
		const o = order();
		cancelOrder(db, o.id, null, null, NOON('2026-11-26'));
		expect(orderProfit(db, o.id)).toBeNull();
	});
});

describe('ordersInRange', () => {
	it('lists deposits awaiting pickup', () => {
		const open = order();
		pay(open.id, 'deposit', 1000, '2026-11-24');
		const done = order();
		pickUpOrder(db, done.id, null, NOON('2026-11-25'));
		const r = ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' });
		expect(r.awaiting).toEqual([
			{
				id: open.id,
				number: open.number,
				customer: 'Jane Doe',
				dueDate: '2026-11-25',
				paidCents: 1000
			}
		]);
		expect(r.pickedUp.map((o) => o.id)).toEqual([done.id]);
		expect(r.pickedUp[0]).toMatchObject({ pickedUpOn: '2026-11-25', kind: 'final' });
	});

	it('a refund alone in the period does not list an open order as awaiting pickup', () => {
		const open = order();
		pay(open.id, 'deposit', 1000, '2026-11-16');
		pay(open.id, 'refund', 400, '2026-11-24');
		const r = ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' });
		expect(r.awaiting).toEqual([]);
		// A deposit in the period lists it, with the refund netted from paid so far.
		pay(open.id, 'deposit', 500, '2026-11-25');
		expect(ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' }).awaiting).toMatchObject([
			{ id: open.id, paidCents: 1100 }
		]);
	});

	it('a refund after pickup counts in order profit, not before pickup', () => {
		const o = order();
		pay(o.id, 'payment', 2500, '2026-11-24');
		pay(o.id, 'refund', 300, '2026-11-24');
		pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		pay(o.id, 'refund', 500, '2026-11-27');
		expect(orderProfit(db, o.id)).toMatchObject({ refundsCents: -500, profitCents: 2000 });
	});
});
