import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { count } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	expenseLines,
	expenses,
	items,
	packages,
	payees,
	stockMovements
} from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import {
	archiveExpenseCategory,
	listExpenseCategories
} from '../../src/lib/server/expenses/categories';
import {
	expenseTotals,
	getExpense,
	lastPrices,
	listExpenses,
	purchaseSources,
	recordExpense,
	voidExpense,
	type ExpenseInput
} from '../../src/lib/server/expenses/expenses';
import {
	ARCHIVED_NAME,
	addPackage,
	archiveItem,
	archivePackage,
	createItem,
	findItemByName,
	getItem,
	listPackages
} from '../../src/lib/server/inventory/items';
import { changeMeasure } from '../../src/lib/server/inventory/measure';
import { attachBarcode, findByBarcode } from '../../src/lib/server/inventory/barcodes';
import { listMovements, recordCount, voidMovement } from '../../src/lib/server/inventory/ledger';
import { BAD_BARCODE } from '../../src/lib/barcodes';
import { localNoonUtc } from '../../src/lib/dates';
import { archiveProduct, createProduct } from '../../src/lib/server/products/products';
import { recordSale } from '../../src/lib/server/selling/sales';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { productMovements, products } from '../../src/lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { createEvent } from '../../src/lib/server/events/events';
import { createOrder } from '../../src/lib/server/orders/orders';

const LB = 453.59237;
const NOW = Date.UTC(2026, 10, 20, 15);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const TEXT = new TextEncoder().encode('not a photo at all');

let db: AppDb;
let dir: string;
let flour: { id: string; pkg: string };
let sugar: { id: string; pkg: string };
let butter: { id: string; pkg: string };

function stocked(name: string, lb: number) {
	const item = createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'lb' });
	return { id: item.id, pkg: addPackage(db, item.id, { size: lb, unit: 'lb' }).id };
}

const cat = (name: string) =>
	listExpenseCategories(db, { includeArchived: true }).find((c) => c.name === name)!.id;

const stock = (item: { id: string; pkg: string }, n: number, priceEachCents: number) => ({
	kind: 'stock' as const,
	itemId: item.id,
	packageId: item.pkg,
	count: n,
	priceEachCents
});

const tripLines = () => [stock(flour, 1, 333), stock(sugar, 1, 333), stock(butter, 2, 167)];

function record(input: Partial<ExpenseInput>, now = NOW) {
	return recordExpense(
		db,
		{
			spentOn: '',
			amountCents: 1000,
			categoryId: null,
			payee: 'Costco',
			lines: [],
			userId: null,
			...input
		},
		{ timeZone: 'UTC', now, receiptsDir: dir }
	);
}

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

function snapshot() {
	const n = (t: SQLiteTable) => db.select({ n: count() }).from(t).get()!.n;
	return {
		expenses: n(expenses),
		lines: n(expenseLines),
		payees: n(payees),
		items: n(items),
		packages: n(packages),
		movements: n(stockMovements),
		files: existsSync(dir) ? readdirSync(dir).length : 0
	};
}

beforeEach(() => {
	db = openDb(':memory:');
	dir = join(mkdtempSync(join(tmpdir(), 'cottage-expenses-')), 'receipts');
	flour = stocked('Flour', 5);
	sugar = stocked('Sugar', 4);
	butter = stocked('Butter', 1);
});

afterEach(() => {
	rmSync(join(dir, '..'), { recursive: true, force: true });
});

describe('recordExpense', () => {
	it('records a simple expense as one other line', () => {
		const { id } = record({
			amountCents: 1250,
			payee: ' Farmers  market ',
			categoryId: cat('Booth & event fees'),
			paymentMethod: ' Cash ',
			note: ''
		});
		const e = getExpense(db, id)!;
		expect(e).toMatchObject({
			spentOn: '2026-11-20',
			amountCents: 1250,
			adjustmentCents: 0,
			businessCents: 1250,
			paymentMethod: 'Cash',
			note: null,
			receiptFile: null,
			voided: false
		});
		expect(e.payee.name).toBe('Farmers market');
		expect(e.lines).toHaveLength(1);
		expect(e.lines[0]).toMatchObject({
			kind: 'other',
			categoryName: 'Booth & event fees',
			lineCents: 1250,
			allocatedCents: 1250
		});
	});

	it('spreads a coupon over a mixed trip and stores the amount paid as typed', () => {
		const { id } = record({ amountCents: 2500, adjustmentCents: -10, lines: tripLines() });
		const e = getExpense(db, id)!;
		expect(e.lines.map((l) => l.lineCents)).toEqual([333, 333, 334]);
		expect(e.lines.map((l) => l.allocatedCents)).toEqual([330, 330, 330]);
		expect(e.lines.every((l) => l.categoryName === 'Ingredients')).toBe(true);
		expect(e.lines[2]).toMatchObject({ itemName: 'Butter', packageLabel: '1 lb', count: 2 });
		expect(e).toMatchObject({ businessCents: 990, amountCents: 2500, adjustmentCents: -10 });

		const purchase = listMovements(db, butter.id)[0];
		expect(purchase.type).toBe('purchase');
		expect(purchase.unitCostCents).toBeCloseTo(330 / (2 * LB), 12);
		expect(getItem(db, flour.id)!.onHandBase).toBeCloseTo(5 * LB);
		expect(getItem(db, sugar.id)!.onHandBase).toBeCloseTo(4 * LB);
		expect(getItem(db, butter.id)!.onHandBase).toBeCloseTo(2 * LB);
		expect(getItem(db, butter.id)!.avgCostCentsPerBase).toBeCloseTo(330 / (2 * LB), 12);
	});

	it('creates a new item and package inline', () => {
		record({
			amountCents: 1599,
			lines: [
				{
					kind: 'stock',
					newItem: { name: 'Pecans', itemKind: 'ingredient' },
					newPackage: { size: 2, unit: 'lb' },
					count: 1,
					priceEachCents: 1599
				},
				{
					kind: 'stock',
					newItem: { name: 'Cake boxes', itemKind: 'packaging' },
					newPackage: { size: 1, unit: 'dozen' },
					count: 1,
					priceEachCents: 0
				}
			]
		});
		const pecans = findItemByName(db, 'Pecans')!;
		expect(pecans).toMatchObject({ dimension: 'mass', displayUnit: 'lb', category: null });
		expect(pecans.onHandBase).toBeCloseTo(2 * LB);
		const [pkg] = listPackages(db, pecans.id);
		expect(pkg.label).toBe('2 lb');
		expect(pkg.sizeBase).toBeCloseTo(2 * LB);
		const boxes = findItemByName(db, 'Cake boxes')!;
		expect(boxes).toMatchObject({ kind: 'packaging', dimension: 'count', displayUnit: 'each' });
		expect(boxes.onHandBase).toBe(12);
	});

	it('reuses a live package of the same size instead of adding another', () => {
		const line = {
			kind: 'stock' as const,
			itemId: flour.id,
			newPackage: { size: 80, unit: 'oz' as const },
			count: 1,
			priceEachCents: 400
		};
		const { id } = record({ amountCents: 400, lines: [line] });
		expect(listPackages(db, flour.id, { includeArchived: true }).map((p) => p.id)).toEqual([
			flour.pkg
		]);
		expect(getExpense(db, id)!.lines[0]).toMatchObject({
			packageId: flour.pkg,
			packageLabel: '5 lb'
		});
		expect(getItem(db, flour.id)!.onHandBase).toBeCloseTo(5 * LB);

		// An archived package of that size is not reused.
		archivePackage(db, flour.pkg);
		record({ amountCents: 400, lines: [{ ...line, newPackage: { size: 5, unit: 'lb' } }] });
		expect(listPackages(db, flour.id).map((p) => p.label)).toEqual(['5 lb']);
		expect(listPackages(db, flour.id)[0].id).not.toBe(flour.pkg);
	});

	it('saves a receipt photo', () => {
		const { id } = record({ categoryId: cat('Other'), receipt: JPEG });
		const e = getExpense(db, id)!;
		expect(e).toMatchObject({ receiptFile: `${id}.jpg`, receiptMime: 'image/jpeg' });
		expect(readdirSync(dir)).toEqual([`${id}.jpg`]);
	});

	it('stores a past date as the calendar day and refuses a future one', () => {
		const { id } = record({ spentOn: '2026-11-02', categoryId: cat('Other') });
		expect(getExpense(db, id)!.spentOn).toBe('2026-11-02');
		const { id: stockId } = record({ spentOn: '2026-11-02', lines: [stock(flour, 1, 400)] });
		expect(listMovements(db, flour.id)[0].occurredAt).toBe(localNoonUtc(2026, 11, 2, 'UTC'));
		expect(getExpense(db, stockId)!.spentOn).toBe('2026-11-02');
		expect(fieldsOf(() => record({ spentOn: '2026-11-21', categoryId: cat('Other') }))).toEqual({
			spentOn: "Date can't be in the future"
		});
	});

	describe('invalid input writes nothing', () => {
		const pecans = {
			kind: 'stock' as const,
			newItem: { name: 'Pecans', itemKind: 'ingredient' as const },
			newPackage: { size: 2, unit: 'lb' as const },
			count: 1,
			priceEachCents: 10
		};

		function refused(input: Partial<ExpenseInput>) {
			const before = snapshot();
			const fields = fieldsOf(() => record(input));
			expect(snapshot()).toEqual(before);
			return fields;
		}

		it('saves lines that add up to more than the amount paid', () => {
			const { id } = record({
				amountCents: 800,
				adjustmentCents: -10,
				lines: [...tripLines(), pecans],
				receipt: JPEG
			});
			expect(getExpense(db, id)).toMatchObject({ amountCents: 800, businessCents: 1000 });
		});

		it('stores the items total as the amount paid when it is left blank', () => {
			const { id } = record({ amountCents: null, lines: [stock(flour, 1, 1234)], receipt: JPEG });
			expect(getExpense(db, id)).toMatchObject({ amountCents: 1234, businessCents: 1234 });
		});

		it('still needs an amount when there are no lines', () => {
			const fields = refused({ amountCents: null, categoryId: cat('Other') });
			expect(fields).toEqual({ amount: 'Amount must be greater than 0' });
		});

		it('refuses a discount bigger than the lines', () => {
			const fields = refused({
				amountCents: 2500,
				adjustmentCents: -2000,
				lines: [stock(flour, 1, 330), stock(sugar, 1, 330), { ...pecans, priceEachCents: 330 }],
				receipt: JPEG
			});
			expect(fields).toEqual({ adjustment: "Discounts can't be more than the lines" });
		});

		it('refuses a bad receipt along with every other bad field', () => {
			expect(
				refused({ amountCents: 2500, lines: [...tripLines(), pecans], receipt: TEXT })
			).toEqual({ receipt: 'Choose a photo (JPEG, PNG, WebP or HEIC)' });
			const fields = refused({ payee: ' ', amountCents: 0, lines: [pecans], receipt: TEXT });
			expect(Object.keys(fields).sort()).toEqual(['amount', 'payee', 'receipt']);
		});

		it('refuses a new item named after an archived one', () => {
			archiveItem(
				db,
				createItem(db, { name: 'Walnuts', kind: 'ingredient', dimension: 'mass', displayUnit: 'g' })
					.id
			);
			const fields = refused({
				amountCents: 2500,
				lines: [{ ...pecans, newItem: { name: ' walnuts ', itemKind: 'ingredient' } }],
				receipt: JPEG
			});
			expect(fields['lines.0.item']).toBe(ARCHIVED_NAME);
		});

		it('rolls back everything when the receipt cannot be written', () => {
			writeFileSync(join(dir, '..', 'blocker'), 'x');
			const before = snapshot();
			expect(() =>
				recordExpense(
					db,
					{
						spentOn: '',
						amountCents: 2500,
						categoryId: null,
						payee: 'New store',
						lines: [...tripLines(), pecans],
						receipt: JPEG,
						userId: null
					},
					{ timeZone: 'UTC', now: NOW, receiptsDir: join(dir, '..', 'blocker') }
				)
			).toThrow(/EEXIST/);
			expect(snapshot()).toEqual(before);
			expect(getItem(db, flour.id)!.onHandBase).toBe(0);
		});

		it('checks header and line fields', () => {
			expect(refused({ categoryId: null })).toEqual({ category: 'Choose a category' });
			archiveExpenseCategory(db, cat('Marketing'));
			expect(refused({ categoryId: cat('Marketing') })).toEqual({
				category: 'This category is archived'
			});
			expect(refused({ categoryId: cat('Other'), adjustmentCents: 50 })).toEqual({
				adjustment: 'Add items to spread tax or discounts'
			});
			const fields = refused({
				lines: [
					{ kind: 'stock', itemId: flour.id, packageId: sugar.pkg, count: 0, priceEachCents: -1 },
					{ kind: 'stock', count: 1, priceEachCents: 1 },
					{ kind: 'other', description: ' ', categoryId: cat('Marketing'), amountCents: -5 }
				]
			});
			expect(fields).toEqual({
				'lines.0.package': 'Choose a package for this item',
				'lines.0.count': 'Count must be greater than 0',
				'lines.0.price': 'Price must be 0 or more',
				'lines.1.item': 'Choose an item',
				'lines.1.package': 'Choose a package for this item',
				'lines.2.description': 'Enter a description',
				'lines.2.category': 'This category is archived',
				'lines.2.amount': 'Amount must be 0 or more'
			});
			archiveItem(db, butter.id);
			expect(refused({ lines: [stock(butter, 1, 100)] })).toEqual({
				'lines.0.item': 'This item is archived'
			});
		});
	});

	it('averages unit costs across expenses', () => {
		record({ spentOn: '2026-11-10', lines: [stock(flour, 1, 400)] });
		record({ spentOn: '2026-11-12', lines: [stock(flour, 1, 600)] });
		expect(getItem(db, flour.id)!.avgCostCentsPerBase).toBeCloseTo(
			(400 / (5 * LB) + 600 / (5 * LB)) / 2,
			12
		);
	});
});

describe('voidExpense', () => {
	it('keeps a later count and drops the purchase from the average', () => {
		record({ spentOn: '2026-11-10', lines: [stock(flour, 1, 400)] });
		const { id } = record({ amountCents: 2000, lines: [stock(flour, 2, 1000)] });
		expect(getItem(db, flour.id)!.onHandBase).toBeCloseTo(15 * LB);
		recordCount(db, {
			occurredAt: NOW + 1000,
			userId: null,
			counts: [{ itemId: flour.id, actualBase: 4 * LB, reason: 'counted' }]
		});

		const purchase = listMovements(db, flour.id).find((m) => m.type === 'purchase')!;
		expect(fieldsOf(() => voidMovement(db, purchase.id, 'typo', NOW)).movement).toBe(
			'This came from an expense - void the expense instead'
		);
		expect(fieldsOf(() => voidExpense(db, id, '  ', NOW))).toEqual({
			reason: 'Give a reason for voiding'
		});

		voidExpense(db, id, ' entered twice ', NOW + 2000);
		const item = getItem(db, flour.id)!;
		expect(item.onHandBase).toBeCloseTo(4 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(400 / (5 * LB), 12);
		expect(getExpense(db, id)).toMatchObject({ voided: true, voidReason: 'entered twice' });
		expect(
			listMovements(db, flour.id, { includeVoided: true }).find((m) => m.id === purchase.id)
		).toMatchObject({ voided: true, voidReason: 'entered twice' });

		voidExpense(db, id, 'again', NOW + 3000);
		expect(getExpense(db, id)!.voidReason).toBe('entered twice');
	});
});

describe('correcting an expense', () => {
	const DAY = 24 * 60 * 60 * 1000;

	function correct(id: string, input: Partial<ExpenseInput>, reason = 'Wrong amount') {
		return record({ ...input, replaces: { id, reason } }, NOW + DAY);
	}

	it('saves the new expense and voids the original with the reason', () => {
		const { id: original } = record({ amountCents: 1000, lines: [stock(flour, 2, 500)] });
		const { id } = correct(original, { amountCents: 800, lines: [stock(flour, 2, 400)] });
		expect(id).not.toBe(original);
		expect(getExpense(db, original)).toMatchObject({ voided: true, voidReason: 'Wrong amount' });
		expect(getExpense(db, id)).toMatchObject({ voided: false, amountCents: 800 });
		const item = getItem(db, flour.id)!;
		expect(item.onHandBase).toBeCloseTo(10 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(800 / (10 * LB), 12);
		expect(listMovements(db, flour.id).filter((m) => m.type === 'purchase')).toHaveLength(1);
	});

	it('keeps a later count and uses the corrected price', () => {
		const { id: original } = record({
			spentOn: '2026-11-01',
			amountCents: 1000,
			lines: [stock(butter, 10, 100)]
		});
		recordCount(db, {
			occurredAt: localNoonUtc(2026, 11, 5, 'UTC'),
			userId: null,
			// A count equal to what is expected writes no row, so count 1 lb short.
			counts: [{ itemId: butter.id, actualBase: 9 * LB, reason: 'counted' }]
		});
		correct(original, { spentOn: '2026-11-01', amountCents: 720, lines: [stock(butter, 8, 90)] });
		const item = getItem(db, butter.id)!;
		// The count is absolute, so the corrected purchase does not shift it.
		expect(item.onHandBase).toBeCloseTo(9 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(720 / (8 * LB), 12);
		const purchases = listMovements(db, butter.id).filter((m) => m.type === 'purchase');
		expect(purchases).toHaveLength(1);
		expect(purchases[0].occurredAt).toBe(localNoonUtc(2026, 11, 1, 'UTC'));
	});

	it('takes the corrected quantity when there is no count', () => {
		const { id: original } = record({
			spentOn: '2026-11-01',
			amountCents: 1000,
			lines: [stock(butter, 10, 100)]
		});
		expect(getItem(db, butter.id)!.onHandBase).toBeCloseTo(10 * LB);
		correct(original, { spentOn: '2026-11-01', amountCents: 720, lines: [stock(butter, 8, 90)] });
		expect(getItem(db, butter.id)!.onHandBase).toBeCloseTo(8 * LB);
		expect(getItem(db, butter.id)!.avgCostCentsPerBase).toBeCloseTo(720 / (8 * LB), 12);
	});

	it('needs a reason and changes nothing without one', () => {
		const { id: original } = record({ categoryId: cat('Other') });
		const before = snapshot();
		expect(fieldsOf(() => correct(original, { categoryId: cat('Other') }, '  '))).toEqual({
			replaceReason: 'Give a reason for the correction'
		});
		expect(snapshot()).toEqual(before);
		expect(getExpense(db, original)!.voided).toBe(false);
	});

	it('refuses to replace an expense that was already voided', () => {
		const { id: original } = record({ categoryId: cat('Other') });
		voidExpense(db, original, 'duplicate', NOW);
		const before = snapshot();
		expect(fieldsOf(() => correct(original, { categoryId: cat('Other') }))).toEqual({
			replaces: 'This expense was already voided'
		});
		expect(snapshot()).toEqual(before);
		expect(getExpense(db, original)!.voidReason).toBe('duplicate');
	});

	it('leaves the original alone when the new expense is invalid', () => {
		const { id: original } = record({ amountCents: 1000, lines: [stock(flour, 2, 500)] });
		const before = snapshot();
		expect(
			fieldsOf(() => correct(original, { amountCents: 0, lines: [stock(flour, 2, 400)] }))
		).toEqual({ amount: 'Amount must be greater than 0' });
		expect(snapshot()).toEqual(before);
		expect(getExpense(db, original)!.voided).toBe(false);
		expect(getItem(db, flour.id)!.onHandBase).toBeCloseTo(10 * LB);
	});

	it('carries the receipt over unless a new photo is given', () => {
		const { id: original } = record({ categoryId: cat('Other'), receipt: JPEG });
		const { id } = correct(original, { amountCents: 900, categoryId: cat('Other') });
		expect(getExpense(db, id)).toMatchObject({
			receiptFile: `${id}.jpg`,
			receiptMime: 'image/jpeg'
		});
		expect(readdirSync(dir).sort()).toEqual([`${id}.jpg`, `${original}.jpg`].sort());
		expect(Array.from(readFileSync(join(dir, `${id}.jpg`)))).toEqual(Array.from(JPEG));

		const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
		const { id: again } = correct(id, { amountCents: 900, categoryId: cat('Other'), receipt: PNG });
		expect(getExpense(db, again)).toMatchObject({
			receiptFile: `${again}.png`,
			receiptMime: 'image/png'
		});
	});
});

describe('reading', () => {
	it('remembers the last price per package and payee', () => {
		const first = record({ spentOn: '2026-11-10', payee: 'Costco', lines: [stock(flour, 1, 400)] });
		const { id: walmart } = record({
			spentOn: '2026-11-12',
			payee: 'Walmart',
			lines: [stock(flour, 1, 450)]
		});
		const costco = getExpense(db, first.id)!.payee.id;
		const walmartPayee = getExpense(db, walmart)!.payee.id;
		const hint = (payeeId: string | null) =>
			lastPrices(db).find((p) => p.packageId === flour.pkg && p.payeeId === payeeId)
				?.priceEachCents;
		expect(hint(costco)).toBe(400);
		expect(hint(walmartPayee)).toBe(450);
		expect(hint(null)).toBe(450);
		voidExpense(db, walmart, 'wrong', NOW);
		expect(hint(null)).toBe(400);
		expect(hint(walmartPayee)).toBeUndefined();
	});

	it('uses the later entry when two purchases share a day', () => {
		record({ lines: [stock(flour, 1, 400)] });
		record({ lines: [stock(flour, 1, 425)] });
		expect(lastPrices(db).find((p) => p.payeeId === null)!.priceEachCents).toBe(425);
	});

	it('totals business spending by category, skipping voided expenses', () => {
		record({ amountCents: 1250, payee: 'Farmers market', categoryId: cat('Booth & event fees') });
		record({ amountCents: 2500, adjustmentCents: -10, lines: tripLines() });
		const { id: voided } = record({ amountCents: 700, categoryId: cat('Other') });
		voidExpense(db, voided, 'duplicate', NOW);
		record({ spentOn: '2026-10-31', amountCents: 900, categoryId: cat('Other') });

		expect(expenseTotals(db, { from: '2026-11-01', to: '2026-11-30' })).toEqual({
			businessCents: 2240,
			byCategory: [
				{ categoryId: cat('Ingredients'), name: 'Ingredients', cents: 990 },
				{ categoryId: cat('Booth & event fees'), name: 'Booth & event fees', cents: 1250 }
			]
		});
		expect(expenseTotals(db, { from: '2026-10-31', to: '2026-10-31' }).businessCents).toBe(900);
	});

	it('lists a month newest first', () => {
		const a = record({ spentOn: '2026-11-03', categoryId: cat('Other'), receipt: JPEG });
		const b = record({
			spentOn: '2026-11-05',
			amountCents: 1500,
			lines: [
				stock(flour, 1, 400),
				{ kind: 'other', description: 'Flyers', categoryId: cat('Marketing'), amountCents: 600 }
			]
		});
		const c = record({ spentOn: '2026-11-05', categoryId: cat('Other') });
		record({ spentOn: '2026-10-30', categoryId: cat('Other') });
		voidExpense(db, c.id, 'oops', NOW);

		const rows = listExpenses(db, { from: '2026-11-01', to: '2026-11-30' });
		expect(rows.map((r) => r.id)).toEqual([b.id, a.id]);
		expect(rows[0]).toMatchObject({
			spentOn: '2026-11-05',
			payeeName: 'Costco',
			amountCents: 1500,
			businessCents: 1000,
			categoryText: '2 categories',
			hasReceipt: false,
			voided: false
		});
		expect(rows[1]).toMatchObject({ categoryText: 'Other', hasReceipt: true });
		const all = listExpenses(db, { from: '2026-11-01', to: '2026-11-30', includeVoided: true });
		expect(all.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
		expect(all[0].voided).toBe(true);
	});

	it('lists expenses between two dates', () => {
		const a = record({ spentOn: '2026-10-30', categoryId: cat('Other') });
		const b = record({ spentOn: '2026-11-05', categoryId: cat('Other') });
		record({ spentOn: '2026-11-19', categoryId: cat('Other') });
		const rows = listExpenses(db, { from: '2026-10-30', to: '2026-11-10' });
		expect(rows.map((r) => r.id)).toEqual([b.id, a.id]);
		expect(rows[0]).toMatchObject({ itemCount: 1, matchCents: null });
	});

	it('searches payee, item, product, description and note', () => {
		const mugs = createProduct(db, {
			name: 'Zebramug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const byPayee = record({ payee: 'Quuxmart', categoryId: cat('Other') });
		const byItem = record({ amountCents: 500, lines: [stock(flour, 1, 500)] });
		const byProduct = record({
			amountCents: 200,
			lines: [{ kind: 'resale', productId: mugs.id, count: 1, priceEachCents: 200 }]
		});
		const byDesc = record({
			amountCents: 300,
			lines: [
				{
					kind: 'other',
					description: 'Flamingo flyers',
					categoryId: cat('Marketing'),
					amountCents: 300
				}
			]
		});
		const byNote = record({ note: 'for the Gnomefest', categoryId: cat('Other') });
		const range = { from: '2026-11-01', to: '2026-11-30' };
		const ids = (q: string) => listExpenses(db, { ...range, q }).map((r) => r.id);
		expect(ids('QUUX')).toEqual([byPayee.id]);
		expect(ids('flour')).toEqual([byItem.id]);
		expect(ids('zebra')).toEqual([byProduct.id]);
		expect(ids('flamingo')).toEqual([byDesc.id]);
		expect(ids('gnomefest')).toEqual([byNote.id]);
		expect(ids('nothing here')).toEqual([]);
	});

	it('filters by category and gives the matching lines’ amount', () => {
		const e = record({
			amountCents: 3000,
			lines: [
				stock(flour, 1, 2000),
				{ kind: 'other', description: 'Boxes', categoryId: cat('Packaging'), amountCents: 1000 }
			]
		});
		record({ categoryId: cat('Marketing') });
		const range = { from: '2026-11-01', to: '2026-11-30' };
		const rows = listExpenses(db, { ...range, categoryId: cat('Ingredients') });
		expect(rows.map((r) => r.id)).toEqual([e.id]);
		expect(rows[0]).toMatchObject({ matchCents: 2000, businessCents: 3000, itemCount: 2 });
		const total = expenseTotals(db, range).byCategory.find((c) => c.name === 'Ingredients')!.cents;
		expect(rows.reduce((n, r) => n + (r.matchCents ?? 0), 0)).toBe(total);
	});

	it('links purchase rows to their expense', () => {
		const { id } = record({ amountCents: 2500, payee: 'Costco', lines: tripLines() });
		const m = listMovements(db, butter.id)[0];
		const sources = purchaseSources(db, [m.id, 'unknown']);
		expect(sources.get(m.id)).toEqual({ expenseId: id, payeeName: 'Costco' });
		expect(sources.size).toBe(1);
		expect(purchaseSources(db, []).size).toBe(0);
		expect(getExpense(db, 'missing')).toBeNull();
	});
});

describe('packages that need a size', () => {
	function switched() {
		const item = createItem(db, {
			name: 'Rosewater',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'cup'
		});
		const pkg = addPackage(db, item.id, { size: 1, unit: 'cup' }).id;
		changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		return { id: item.id, pkg };
	}

	it('asks for the size when none comes with the package', () => {
		const r = switched();
		expect(fieldsOf(() => record({ lines: [stock(r, 1, 300)] }))['lines.0.package']).toBe(
			"Enter this package's size"
		);
	});

	it('sets the size, clears the flag and stocks count times the size', () => {
		const r = switched();
		record({
			lines: [{ ...stock(r, 2, 300), newPackage: { size: 500, unit: 'g' } }]
		});
		const pkg = listPackages(db, r.id).find((p) => p.id === r.pkg)!;
		expect(pkg.sizeBase).toBe(500);
		expect(pkg.needsSize).toBe(false);
		expect(pkg.label).toBe('500 g');
		expect(getItem(db, r.id)!.onHandBase).toBe(1000);
	});

	it('a correction to a line from before the switch says it cannot change', () => {
		const item = createItem(db, {
			name: 'Rosewater',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'ml'
		});
		const pkg = addPackage(db, item.id, { size: 500, unit: 'ml' }).id;
		const { id } = record({
			spentOn: '2026-11-18',
			lines: [stock({ id: item.id, pkg }, 1, 300)]
		});
		changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		const line = {
			...stock({ id: item.id, pkg }, 1, 300),
			newPackage: { size: 500, unit: 'g' as const }
		};
		const before = snapshot();
		expect(
			fieldsOf(() =>
				record({ spentOn: '2026-11-18', lines: [line], replaces: { id, reason: 'Typo' } })
			)
		).toEqual({
			spentOn:
				"Rosewater was switched to weight on Nov 20, 2026, so lines for it dated before then can't change."
		});
		expect(snapshot()).toEqual(before);
		expect(getExpense(db, id)!.voided).toBe(false);
	});

	it('a new expense dated before the switch shows the standard advice on its date', () => {
		const r = switched();
		const line = { ...stock(r, 1, 300), newPackage: { size: 500, unit: 'g' as const } };
		const before = snapshot();
		expect(fieldsOf(() => record({ spentOn: '2026-11-18', lines: [line] }))).toEqual({
			spentOn: 'Rosewater was switched to weight on Nov 20, 2026. Use a later date.'
		});
		expect(snapshot()).toEqual(before);
	});

	it('does not match a same-size package that still needs a size', () => {
		// 500 ml is the stale size; a new 500 g must not be taken for it.
		const item = createItem(db, {
			name: 'Vanilla',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'ml'
		});
		const stale = addPackage(db, item.id, { size: 500, unit: 'ml' });
		changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		const { id } = record({
			lines: [
				{
					kind: 'stock',
					itemId: item.id,
					newPackage: { size: 500, unit: 'g' },
					count: 1,
					priceEachCents: 100
				}
			]
		});
		const line = getExpense(db, id)!.lines[0];
		expect(line.packageId).not.toBe(stale.id);
		expect(listPackages(db, item.id).find((p) => p.id === stale.id)!.needsSize).toBe(true);
	});
});

describe('barcodes on lines', () => {
	it('an unknown barcode on a new package is remembered on save', () => {
		const { id } = record({
			amountCents: 500,
			lines: [
				{
					kind: 'stock',
					itemId: flour.id,
					newPackage: { size: 4, unit: 'lb' },
					barcodes: ['036000291452'],
					count: 1,
					priceEachCents: 500
				}
			]
		});
		const line = getExpense(db, id)!.lines[0];
		expect(findByBarcode(db, '0036000291452')?.packageId).toBe(line.packageId);
		expect(line.packageId).not.toBe(flour.pkg);
	});

	it('a barcode on an existing package line attaches to it', () => {
		record({
			amountCents: 500,
			lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
		});
		expect(findByBarcode(db, '0036000291452')?.packageId).toBe(flour.pkg);
	});

	it('a code already on the same package is fine', () => {
		attachBarcode(db, flour.pkg, '036000291452');
		record({ amountCents: 500, lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }] });
		expect(findByBarcode(db, '0036000291452')?.packageId).toBe(flour.pkg);
	});

	it('a barcode owned by another package is refused and nothing is saved', () => {
		attachBarcode(db, sugar.pkg, '036000291452');
		const before = snapshot();
		const fields = fieldsOf(() =>
			record({
				amountCents: 500,
				lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
			})
		);
		expect(fields['lines.0.barcode']).toMatch(/^This barcode is already on /);
		expect(snapshot()).toEqual(before);
	});

	it('a new package cannot take an owned code', () => {
		attachBarcode(db, flour.pkg, '036000291452');
		const fields = fieldsOf(() =>
			record({
				amountCents: 500,
				lines: [
					{
						kind: 'stock',
						itemId: flour.id,
						newPackage: { size: 4, unit: 'lb' },
						barcodes: ['036000291452'],
						count: 1,
						priceEachCents: 500
					}
				]
			})
		);
		expect(fields['lines.0.barcode']).toMatch(/^This barcode is already on /);
	});

	it('the same barcode on two lines is refused', () => {
		const fields = fieldsOf(() =>
			record({
				amountCents: 1000,
				lines: [
					{ ...stock(flour, 1, 500), barcodes: ['036000291452'] },
					{ ...stock(sugar, 1, 500), barcodes: ['0036000291452'] }
				]
			})
		);
		expect(fields['lines.1.barcode']).toBe('This barcode is on two lines');
		expect(fields['lines.0.barcode']).toBeUndefined();
	});

	it('a bad barcode is refused', () => {
		const fields = fieldsOf(() =>
			record({
				amountCents: 500,
				lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291453'] }]
			})
		);
		expect(fields['lines.0.barcode']).toBe(BAD_BARCODE);
	});

	it('a voided expense keeps its barcodes', () => {
		const { id } = record({
			amountCents: 500,
			lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
		});
		voidExpense(db, id, 'oops', NOW);
		expect(findByBarcode(db, '0036000291452')?.packageId).toBe(flour.pkg);
	});

	it('refuses a made item on an expense line', () => {
		const cookies = createItem(db, {
			name: 'Cookies',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		});
		const fields = fieldsOf(() =>
			record({
				amountCents: 500,
				lines: [
					{ kind: 'stock', itemId: cookies.id, packageId: 'x', count: 1, priceEachCents: 500 }
				]
			})
		);
		expect(fields['lines.0.item']).toBe('Choose an item');
	});
});

describe('resale lines', () => {
	const resale = (productId: string, count: number, priceEachCents: number) => ({
		kind: 'resale' as const,
		productId,
		count,
		priceEachCents
	});
	const prod = (id: string) => db.select().from(products).where(eq(products.id, id)).get()!;

	it('a resale line adds fresh stock at its allocated cost', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		// 10 mugs at $2.00 plus $2.00 tax spread onto the line: $22.00 for 10 = 220 cents each.
		const { id } = record({
			amountCents: 2200,
			adjustmentCents: 200,
			lines: [resale(mugs.id, 10, 200)]
		});
		const line = getExpense(db, id)!.lines[0];
		expect(line).toMatchObject({ kind: 'resale', count: 10, allocatedCents: 2200 });
		const rows = db
			.select()
			.from(productMovements)
			.where(eq(productMovements.productId, mugs.id))
			.all();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			type: 'purchase',
			freshDelta: 10,
			frozenDelta: 0,
			unitCostCents: 220,
			expenseLineId: line.id
		});
		expect(prod(mugs.id)).toMatchObject({ freshQty: 10, avgCostCents: 220 });
	});

	it('voiding the expense removes it', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		addStockByHand(db, {
			productId: mugs.id,
			qty: 2,
			unitCostCents: 100,
			frozen: false,
			occurredAt: NOW - 1000,
			userId: null
		});
		const { id } = record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		expect(prod(mugs.id).freshQty).toBe(12);
		voidExpense(db, id, 'Wrong', NOW);
		expect(prod(mugs.id)).toMatchObject({ freshQty: 2, avgCostCents: 100 });
	});

	it('a correction re-records the stock', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		const first = record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		record({
			amountCents: 1500,
			lines: [resale(mugs.id, 5, 300)],
			replaces: { id: first.id, reason: 'Miscounted' }
		});
		expect(prod(mugs.id)).toMatchObject({ freshQty: 5, avgCostCents: 300 });
	});

	const sellMugs = (productId: string, qty: number) =>
		recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: NOW + 500,
			eventId: null,
			paymentTypeId: listPaymentTypes(db)[0].id,
			cashReceivedCents: null,
			saleDiscount: null,
			lines: [{ kind: 'product', productId, qty, discount: null }],
			userId: null
		});

	it('voiding a resale expense that takes stock below zero flags Needs a count', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		const { id } = record({ amountCents: 2000, lines: [resale(mugs.id, 4, 500)] });
		sellMugs(mugs.id, 3);
		expect(prod(mugs.id)).toMatchObject({ freshQty: 1, needsCountAt: null });
		voidExpense(db, id, 'Wrong', NOW + 1000);
		expect(prod(mugs.id)).toMatchObject({ freshQty: -3, needsCountAt: NOW + 1000 });
	});

	it('a correction to fewer than were sold flags Needs a count', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		const first = record({ amountCents: 2000, lines: [resale(mugs.id, 4, 500)] });
		sellMugs(mugs.id, 3);
		// A correction voids and re-adds in one step: it flags only for where stock ends up.
		const second = record(
			{
				amountCents: 1500,
				lines: [resale(mugs.id, 3, 500)],
				replaces: { id: first.id, reason: 'Miscounted' }
			},
			NOW + 1000
		);
		expect(prod(mugs.id)).toMatchObject({ freshQty: 0, needsCountAt: null });
		record(
			{
				amountCents: 1000,
				lines: [resale(mugs.id, 2, 500)],
				replaces: { id: second.id, reason: 'Miscounted again' }
			},
			NOW + 2000
		);
		expect(prod(mugs.id)).toMatchObject({ freshQty: -1, needsCountAt: NOW + 2000 });
	});

	it('correcting an expense whose resale product was archived since still saves', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		const first = record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		archiveProduct(db, mugs.id);
		record({
			amountCents: 1500,
			lines: [resale(mugs.id, 5, 300)],
			replaces: { id: first.id, reason: 'Miscounted' }
		});
		expect(prod(mugs.id)).toMatchObject({ freshQty: 5, avgCostCents: 300 });
		// A new expense still can't buy an archived product.
		expect(fieldsOf(() => record({ amountCents: 500, lines: [resale(mugs.id, 1, 500)] }))).toEqual({
			'lines.0.product': 'Choose a product'
		});
	});

	it('refuses an unknown product or a bad count', () => {
		const mugs = createProduct(db, { name: 'Mug', priceCents: 1500, taxable: true, forSale: true });
		expect(fieldsOf(() => record({ amountCents: 500, lines: [resale('nope', 1, 500)] }))).toEqual({
			'lines.0.product': 'Choose a product'
		});
		expect(
			fieldsOf(() => record({ amountCents: 500, lines: [resale(mugs.id, 1.5, 500)] }))
		).toEqual({ 'lines.0.count': 'Count must be a whole number of 1 or more' });
	});
});

describe('tagged to an event or order', () => {
	const newOrder = () =>
		createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-01',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: []
			},
			null,
			NOW
		);

	it('stores the order and returns it', () => {
		const o = newOrder();
		const { id } = record({ categoryId: cat('Packaging'), orderId: o.id });
		expect(getExpense(db, id)).toMatchObject({ orderId: o.id, eventId: null });
	});

	it('stores the event and returns it', () => {
		const ev = createEvent(db, { name: 'Fair', date: '2026-11-20' });
		const { id } = record({ categoryId: cat('Booth & event fees'), eventId: ev.id });
		expect(getExpense(db, id)).toMatchObject({ eventId: ev.id, orderId: null });
	});

	it('is untagged by default', () => {
		const { id } = record({ categoryId: cat('Packaging') });
		expect(getExpense(db, id)).toMatchObject({ eventId: null, orderId: null });
	});

	it('refuses an unknown event or order and writes nothing', () => {
		const before = snapshot();
		expect(fieldsOf(() => record({ categoryId: cat('Packaging'), eventId: 'nope' }))).toEqual({
			eventId: 'Event not found'
		});
		expect(fieldsOf(() => record({ categoryId: cat('Packaging'), orderId: 'nope' }))).toEqual({
			orderId: 'Order not found'
		});
		expect(snapshot()).toEqual(before);
	});

	it('a correction keeps the tag it is given', () => {
		const ev = createEvent(db, { name: 'Fair', date: '2026-11-20' });
		const first = record({ categoryId: cat('Booth & event fees'), eventId: ev.id }).id;
		const second = record({
			categoryId: cat('Booth & event fees'),
			amountCents: 1200,
			eventId: ev.id,
			replaces: { id: first, reason: 'Typo' }
		}).id;
		expect(getExpense(db, second)).toMatchObject({ eventId: ev.id, amountCents: 1200 });
	});
});
