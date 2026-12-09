import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoreDb } from '../../src/lib/core/db/types';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import {
	recordExpense,
	voidExpense,
	type ExpenseInput
} from '../../src/lib/core/expenses/expenses';
import { categoryChanges, monthlyTotals, priceWatch } from '../../src/lib/core/expenses/trends';
import { addPackage, createItem } from '../../src/lib/core/inventory/items';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const NOW = Date.UTC(2026, 10, 20, 15);

let db: CoreDb;
let dir: string;
let flour: { id: string; lb25: string; kg5: string; lb5: string };

const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

async function record(input: Partial<ExpenseInput>) {
	return await recordExpense(
		db,
		memoryFiles(),
		{
			spentOn: '',
			amountCents: 1000,
			categoryId: null,
			payee: 'Costco',
			lines: [],
			userId: null,
			...input
		},
		{ timeZone: 'UTC', now: NOW }
	);
}

const buy = async (spentOn: string, packageId: string, priceEachCents: number, payee = 'Costco') =>
	await record({
		spentOn,
		payee,
		amountCents: priceEachCents,
		lines: [{ kind: 'stock', itemId: flour.id, packageId, count: 1, priceEachCents }]
	});

const spend = async (spentOn: string, categoryName: string, amountCents: number) =>
	await record({ spentOn, amountCents, categoryId: await cat(categoryName) });

beforeEach(async () => {
	db = await openTestDb();
	dir = join(mkdtempSync(join(tmpdir(), 'cottage-trends-')), 'receipts');
	const item = await createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	flour = {
		id: item.id,
		lb25: (await addPackage(db, item.id, { size: 25, unit: 'lb' })).id,
		kg5: (await addPackage(db, item.id, { size: 5, unit: 'kg' })).id,
		lb5: (await addPackage(db, item.id, { size: 5, unit: 'lb' })).id
	};
});

afterEach(() => {
	rmSync(join(dir, '..'), { recursive: true, force: true });
});

describe('monthlyTotals', () => {
	it('totals the 12 months ending with the given month, zero-filled', async () => {
		await spend('2026-11-03', 'Other', 1000);
		await spend('2026-11-20', 'Other', 500);
		await spend('2026-01-15', 'Other', 700);
		await spend('2025-12-31', 'Other', 900);
		await spend('2025-11-30', 'Other', 9999); // outside the window
		const m = await monthlyTotals(db, '2026-11');
		expect(m).toHaveLength(12);
		expect(m[0]).toEqual({ month: '2025-12', cents: 900 });
		expect(m[1]).toEqual({ month: '2026-01', cents: 700 });
		expect(m[2]).toEqual({ month: '2026-02', cents: 0 });
		expect(m[11]).toEqual({ month: '2026-11', cents: 1500 });
	});

	it('leaves out voided expenses', async () => {
		const e = await spend('2026-11-03', 'Other', 1000);
		await voidExpense(db, e.id, 'oops', NOW);
		expect((await monthlyTotals(db, '2026-11'))[11].cents).toBe(0);
	});
});

describe('categoryChanges', () => {
	it('marks categories up, down, same and new against the previous range', async () => {
		await spend('2026-10-05', 'Ingredients', 1000);
		await spend('2026-10-05', 'Packaging', 2000);
		await spend('2026-10-05', 'Marketing', 500);
		await spend('2026-11-05', 'Ingredients', 1500);
		await spend('2026-11-05', 'Packaging', 1000);
		await spend('2026-11-05', 'Marketing', 500);
		await spend('2026-11-05', 'Other', 300);
		const cur = { from: '2026-11-01', to: '2026-11-30' };
		const prev = { from: '2026-10-01', to: '2026-10-31' };
		const r = await categoryChanges(db, cur, prev);
		const by = (n: string) => r.find((c) => c.name === n)!;
		expect(by('Ingredients')).toMatchObject({
			cents: 1500,
			previousCents: 1000,
			trend: 'up',
			pct: 50
		});
		expect(by('Packaging')).toMatchObject({ trend: 'down', pct: -50 });
		expect(by('Marketing')).toMatchObject({ trend: 'same', pct: 0 });
		expect(by('Other')).toMatchObject({ previousCents: 0, trend: 'new', pct: null });
		expect(r.map((c) => c.name)).toEqual(
			(await listExpenseCategories(db, { includeArchived: true }))
				.map((c) => c.name)
				.filter((n) => r.some((c) => c.name === n))
		);
		expect((await categoryChanges(db, cur, null)).every((c) => c.trend === 'new')).toBe(true);
	});
});

describe('priceWatch', () => {
	const range = { from: '2026-11-01', to: '2026-11-30' };

	it('compares per display unit across package sizes', async () => {
		await buy('2026-10-10', flour.lb25, 1000); // 40 cents per lb
		await buy('2026-11-10', flour.kg5, 500); // 5 kg = 11.02 lb: about 45 cents per lb
		const r = await priceWatch(db, range);
		expect(r).toHaveLength(1);
		expect(r[0]).toMatchObject({ itemName: 'Flour', payeeName: 'Costco', unit: 'lb' });
		expect(r[0].centsPerUnit).toBeCloseTo(45.36, 1);
		expect(r[0].previousCentsPerUnit).toBeCloseTo(40, 5);
		expect(r[0].pct).toBe(13);
	});

	it('uses a purchase from before the range as the previous price', async () => {
		await buy('2026-09-01', flour.lb5, 500); // 100 per lb, long before
		await buy('2026-11-10', flour.lb5, 600); // 120 per lb
		const r = await priceWatch(db, range);
		expect(r.map((x) => x.pct)).toEqual([20]);
	});

	it('compares the latest purchase in the range with the one before it', async () => {
		await buy('2026-11-02', flour.lb5, 500);
		await buy('2026-11-09', flour.lb5, 550);
		await buy('2026-11-20', flour.lb5, 700, 'Sams');
		const r = await priceWatch(db, range);
		expect(r).toHaveLength(1);
		expect(r[0]).toMatchObject({ payeeName: 'Sams', centsPerUnit: 140, previousCentsPerUnit: 110 });
	});

	it('does not count a second line on the same receipt as a rise', async () => {
		await record({
			spentOn: '2026-11-10',
			amountCents: 1500,
			lines: [
				{ kind: 'stock', itemId: flour.id, packageId: flour.lb25, count: 1, priceEachCents: 1000 },
				{ kind: 'stock', itemId: flour.id, packageId: flour.lb5, count: 1, priceEachCents: 500 }
			]
		});
		expect(await priceWatch(db, range)).toEqual([]);
	});

	it('ignores voided expenses and price drops', async () => {
		await buy('2026-10-01', flour.lb5, 500);
		const spike = await buy('2026-11-05', flour.lb5, 900);
		await voidExpense(db, spike.id, 'oops', NOW);
		expect(await priceWatch(db, range)).toEqual([]);
		await buy('2026-11-10', flour.lb5, 400); // a drop
		expect(await priceWatch(db, range)).toEqual([]);
	});
});
