import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { orderLines, orders } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { createProduct } from '../../src/lib/core/products/products';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { createOrder, type OrderLineInput } from '../../src/lib/core/orders/orders';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { cancelOrder, recordPayment } from '../../src/lib/core/orders/payments';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { orderProfit, ordersInRange } from '../../src/lib/core/reports/orders';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const NOON = (d: string) => new Date(`${d}T12:00:00Z`).getTime();

let db: CoreDb;
let dir: string;
let card: string;

beforeEach(async () => {
	db = await openTestDb();
	dir = mkdtempSync(join(tmpdir(), 'ord-'));
	await updateSettings(db, {
		businessName: 'B',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'off',
		taxRateBps: 0
	});
	card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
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

const order = async (lines: OrderLineInput[] = [line(2500)]) =>
	await createOrder(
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

const pay = async (
	orderId: string,
	kind: 'deposit' | 'payment' | 'refund',
	amountCents: number,
	paidOn: string
) =>
	await recordPayment(db, {
		orderId,
		kind,
		amountCents,
		paymentTypeId: card,
		paidOn,
		userId: null,
		now: NOON('2026-11-30')
	});

const expense = async (orderId: string, amountCents: number) =>
	await recordExpense(
		db,
		memoryFiles(),
		{
			spentOn: '2026-11-24',
			amountCents,
			categoryId: (await listExpenseCategories(db, { includeArchived: true })).find(
				(c) => c.name === 'Ingredients'
			)!.id,
			payee: 'Shop',
			lines: [],
			userId: null,
			orderId
		},
		{ timeZone: 'UTC', now: NOON('2026-11-28') }
	);

describe('orderProfit', () => {
	it('final profit after pickup', async () => {
		const o = await order();
		await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		await db.update(orders).set({ costCents: 900 }).where(eq(orders.id, o.id)).run();
		await expense(o.id, 200);
		expect(await orderProfit(db, o.id)).toMatchObject({
			kind: 'final',
			salesCents: 2500,
			refundsCents: 0,
			cogsCents: 900,
			expensesCents: 200,
			profitCents: 1400
		});
	});

	it('a refund after pickup lowers order profit', async () => {
		const o = await order();
		await pay(o.id, 'payment', 2500, '2026-11-25');
		await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		await pay(o.id, 'refund', 500, '2026-11-26');
		expect(await orderProfit(db, o.id)).toMatchObject({
			refundsCents: -500,
			profitCents: 2000
		});
	});

	it('estimate before pickup uses current product cost', async () => {
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 300,
			taxable: false,
			forSale: true
		});
		await addStockByHand(db, {
			productId: p.id,
			qty: 10,
			unitCostCents: 150,
			frozen: false,
			occurredAt: 1,
			userId: null
		});
		const o = await order([
			{ kind: 'product', productId: p.id, qty: 2, priceCents: 300, discount: null }
		]);
		expect(await orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			salesCents: 600,
			cogsCents: 300,
			profitCents: 300,
			costsMissing: false
		});
	});

	it('a custom line with no recipe costs nothing and flags missing costs', async () => {
		const o = await order();
		expect(await orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			cogsCents: 0,
			costsMissing: true,
			missingItems: ['Cake']
		});
	});

	it('a custom line with no recipe uses its rough cost', async () => {
		const o = await order([{ ...line(2500), qty: 2, roughCostCents: 900 }]);
		expect(await orderProfit(db, o.id)).toMatchObject({
			cogsCents: 1800,
			costsMissing: false,
			missingItems: []
		});
	});

	it('a custom line with a recipe ignores and clears any rough cost', async () => {
		const flour = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		await recordOpening(db, {
			itemId: flour.id,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
		const r = await saveRecipe(
			db,
			recipeDraft({ name: 'Cake', yieldCount: '1', lines: [ingDraft(flour.id, { amount: '300' })] })
		);
		const o = await order([{ ...line(2500), recipeId: r, roughCostCents: 900 }]);
		expect((await orderProfit(db, o.id))!.cogsCents).toBe(300);
		expect((await db.select().from(orderLines).all())[0].roughCostCents).toBeNull();
	});

	/** A product holding one item from a recipe costing 600¢ per item (Flour at 1¢/g, 600 g). */
	async function cheesecake(): Promise<string> {
		const flour = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		await recordOpening(db, {
			itemId: flour.id,
			qtyBase: 5000,
			unitCostCents: 1,
			occurredAt: 1,
			userId: null
		});
		const r = await saveRecipe(
			db,
			recipeDraft({
				name: 'Lemon cheesecake',
				yieldCount: '1',
				stages: [stageDraft({ unit: 'count', countLabel: 'cheesecake' })],
				lines: [ingDraft(flour.id, { amount: '600' })]
			})
		);
		const made = (await getRecipe(db, r))!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = await createProduct(db, {
			name: 'Lemon cheesecake',
			priceCents: 4000,
			taxable: false,
			forSale: true
		});
		await saveProductLines(db, p.id, [
			{ key: 'k', kind: 'content', itemId: made, amount: '1', unit: 'each' }
		]);
		return p.id;
	}

	it('costs a made-to-order product from its contents when it has no packaged stock', async () => {
		const pid = await cheesecake();
		const o = await order([
			{ kind: 'product', productId: pid, qty: 2, priceCents: 4000, discount: null }
		]);
		expect(await orderProfit(db, o.id)).toMatchObject({
			kind: 'estimate',
			cogsCents: 1200,
			costsMissing: false,
			missingItems: []
		});
	});

	it('falls back to contents cost when the stock average is 0', async () => {
		const pid = await cheesecake();
		await addStockByHand(db, {
			productId: pid,
			qty: 1,
			unitCostCents: 0,
			frozen: false,
			occurredAt: 1,
			userId: null
		});
		const o = await order([
			{ kind: 'product', productId: pid, qty: 2, priceCents: 4000, discount: null }
		]);
		expect(await orderProfit(db, o.id)).toMatchObject({ cogsCents: 1200, costsMissing: false });
	});

	it('names the lines with no cost', async () => {
		const box = await createProduct(db, {
			name: 'Plain box',
			priceCents: 500,
			taxable: false,
			forSale: true
		});
		const o = await order([
			{ kind: 'product', productId: box.id, qty: 1, priceCents: 500, discount: null },
			line(2500)
		]);
		expect(await orderProfit(db, o.id)).toMatchObject({
			costsMissing: true,
			missingItems: ['Plain box', 'Cake']
		});
	});

	it('cancelled gives null', async () => {
		const o = await order();
		await cancelOrder(db, o.id, null, null, NOON('2026-11-26'));
		expect(await orderProfit(db, o.id)).toBeNull();
	});
});

describe('ordersInRange', () => {
	it('lists deposits awaiting pickup', async () => {
		const open = await order();
		await pay(open.id, 'deposit', 1000, '2026-11-24');
		const done = await order();
		await pickUpOrder(db, done.id, null, NOON('2026-11-25'));
		const r = await ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' });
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

	it('a refund alone in the period does not list an open order as awaiting pickup', async () => {
		const open = await order();
		await pay(open.id, 'deposit', 1000, '2026-11-16');
		await pay(open.id, 'refund', 400, '2026-11-24');
		const r = await ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' });
		expect(r.awaiting).toEqual([]);
		// A deposit in the period lists it, with the refund netted from paid so far.
		await pay(open.id, 'deposit', 500, '2026-11-25');
		expect(
			(await ordersInRange(db, { from: '2026-11-23', to: '2026-11-29' })).awaiting
		).toMatchObject([{ id: open.id, paidCents: 1100 }]);
	});

	it('a refund after pickup counts in order profit, not before pickup', async () => {
		const o = await order();
		await pay(o.id, 'payment', 2500, '2026-11-24');
		await pay(o.id, 'refund', 300, '2026-11-24');
		await pickUpOrder(db, o.id, null, NOON('2026-11-25'));
		await pay(o.id, 'refund', 500, '2026-11-27');
		expect(await orderProfit(db, o.id)).toMatchObject({ refundsCents: -500, profitCents: 2000 });
	});
});
