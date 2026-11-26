import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { updateSettings } from '../../src/lib/server/settings';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense } from '../../src/lib/server/expenses/expenses';
import { createItem } from '../../src/lib/server/inventory/items';
import { createProduct } from '../../src/lib/server/products/products';
import { addStockByHand, freeze } from '../../src/lib/server/products/stock';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { markPrepped } from '../../src/lib/server/kitchen/prep';
import type { RecipeDraft } from '../../src/lib/recipe-draft';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load } from '../../src/routes/(app)/+page.server';

const run = async () => (await (load as unknown as () => unknown)()) as Record<string, unknown>;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, {
		businessName: 'Quinn Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

it('returns server-formatted money strings alongside the cents', async () => {
	expect(await run()).toMatchObject({
		salesCents: 0,
		expensesCents: 0,
		netCents: 0,
		salesText: '$0.00',
		expensesText: '$0.00',
		netText: '$0.00'
	});
});

it('reports no items and nothing running low on a fresh database', async () => {
	expect(await run()).toMatchObject({ hasItems: false, runningLowCount: 0, runningLow: [] });
});

it('lists low items for the Running low card', async () => {
	createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb',
		minimum: 10
	});
	const data = (await run()) as {
		hasItems: boolean;
		runningLowCount: number;
		runningLow: { id: string; name: string; onHandText: string; minimumText: string }[];
	};
	expect(data.hasItems).toBe(true);
	expect(data.runningLowCount).toBe(1);
	expect(data.runningLow[0]).toMatchObject({
		name: 'Flour',
		onHandText: '0 lb',
		minimumText: '10 lb'
	});
});

it("counts this month's business expenses and leaves out last month", async () => {
	const categoryId = listExpenseCategories(db)[0].id;
	const dir = mkdtempSync(join(tmpdir(), 'home-'));
	const spend = (spentOn: string, amountCents: number) =>
		recordExpense(
			db,
			{ spentOn, amountCents, categoryId, payee: 'Target', lines: [], userId: null },
			{ timeZone: 'UTC', receiptsDir: dir }
		);
	const t = new Date();
	const old = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 15));
	spend(old.toISOString().slice(0, 10), 9900);
	spend('', 1250);
	rmSync(dir, { recursive: true, force: true });
	expect(await run()).toMatchObject({
		expensesCents: 1250,
		netCents: -1250,
		expensesText: '$12.50',
		netText: '-$12.50'
	});
});

describe('business time zone near a month boundary', () => {
	afterEach(() => vi.useRealTimers());

	it('uses the business month, not the UTC month', async () => {
		updateSettings(db, {
			businessName: 'Quinn Bakes',
			currency: 'USD',
			timezone: 'America/Los_Angeles'
		});
		// 2026-12-01T03:00Z is still Nov 30 in Los Angeles.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-01T03:00:00Z'));
		const categoryId = listExpenseCategories(db)[0].id;
		const dir = mkdtempSync(join(tmpdir(), 'home-tz-'));
		const spend = (spentOn: string, amountCents: number) =>
			recordExpense(
				db,
				{ spentOn, amountCents, categoryId, payee: 'Target', lines: [], userId: null },
				{ timeZone: 'America/Los_Angeles', receiptsDir: dir }
			);
		spend('2026-11-30', 700);
		spend('2026-11-02', 300);
		// Dec 1 has not started in the business zone, so it cannot be entered yet.
		expect(() => spend('2026-12-01', 5000)).toThrow();
		rmSync(dir, { recursive: true, force: true });
		expect(await run()).toMatchObject({ expensesCents: 1000, expensesText: '$10.00' });
	});
});

it('lists products with stock under ready to sell', async () => {
	const a = createProduct(db, { name: 'Brownie', priceCents: 100, taxable: true, forSale: true });
	const b = createProduct(db, { name: 'Cookie', priceCents: 100, taxable: true, forSale: true });
	createProduct(db, { name: 'Empty', priceCents: 100, taxable: true, forSale: true });
	expect((await run()).readyToSell).toEqual([]);
	addStockByHand(db, {
		productId: b.id,
		qty: 8,
		unitCostCents: 5,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	freeze(db, { productId: b.id, qty: 4, occurredAt: 2, userId: null });
	addStockByHand(db, {
		productId: a.id,
		qty: 3,
		unitCostCents: 5,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	expect((await run()).readyToSell).toEqual([
		{ id: a.id, text: 'Brownie - 3 fresh' },
		{ id: b.id, text: 'Cookie - 4 fresh · 4 frozen' }
	]);
});

it('lists waiting prep kits, oldest first, under prepped and waiting', async () => {
	const flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	const recipeId = saveRecipe(db, {
		name: 'Cookies',
		yieldCount: '12',
		productId: '',
		method: '',
		notes: '',
		containers: [{ key: 'c1', name: 'Dry mix' }],
		lines: [
			{ key: 'l1', kind: 'ingredient', itemId: flour, amount: '5', unit: 'g', container: 'c1' }
		],
		extras: []
	} as unknown as RecipeDraft);
	expect((await run()).prepKits).toEqual([]);
	// 2026-11-25 is a Wednesday.
	const [id] = markPrepped(db, {
		recipeId,
		batches: 2,
		combined: true,
		occurredAt: Date.UTC(2026, 10, 25, 12),
		userId: null
	});
	expect((await run()).prepKits).toEqual([
		{ id, recipeId, text: 'Cookies - 2 batches, prepped Wednesday' }
	]);
});
