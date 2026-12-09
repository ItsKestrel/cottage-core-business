import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { count } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { CoreDb } from '../../src/lib/core/db/types';
import {
	expenseLines,
	expenses,
	items,
	packages,
	payees,
	stockMovements
} from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import {
	archiveExpenseCategory,
	listExpenseCategories
} from '../../src/lib/core/expenses/categories';
import {
	expenseTotals,
	getExpense,
	lastPrices,
	listExpenses,
	purchaseSources,
	recordExpense,
	voidExpense,
	type ExpenseInput
} from '../../src/lib/core/expenses/expenses';
import {
	ARCHIVED_NAME,
	addPackage,
	archiveItem,
	archivePackage,
	createItem,
	findItemByName,
	getItem,
	listPackages
} from '../../src/lib/core/inventory/items';
import { changeMeasure } from '../../src/lib/core/inventory/measure';
import { attachBarcode, findByBarcode } from '../../src/lib/core/inventory/barcodes';
import { listMovements, recordCount, voidMovement } from '../../src/lib/core/inventory/ledger';
import { BAD_BARCODE } from '../../src/lib/barcodes';
import { localNoonUtc } from '../../src/lib/dates';
import { archiveProduct, createProduct } from '../../src/lib/core/products/products';
import { recordSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { addStockByHand } from '../../src/lib/core/products/stock';
import { productMovements, products } from '../../src/lib/core/db/schema';
import { eq } from 'drizzle-orm';
import { createEvent } from '../../src/lib/core/events/events';
import { createOrder } from '../../src/lib/core/orders/orders';
import { openTestDb } from './helpers/db';
import { serverFiles } from '../../src/lib/server/files';

const LB = 453.59237;
const NOW = Date.UTC(2026, 10, 20, 15);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const TEXT = new TextEncoder().encode('not a photo at all');

let db: CoreDb;
let dir: string;
let flour: { id: string; pkg: string };
let sugar: { id: string; pkg: string };
let butter: { id: string; pkg: string };

async function stocked(name: string, lb: number) {
	const item = await createItem(db, {
		name,
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb'
	});
	return { id: item.id, pkg: (await addPackage(db, item.id, { size: lb, unit: 'lb' })).id };
}

const cat = async (name: string) =>
	(await listExpenseCategories(db, { includeArchived: true })).find((c) => c.name === name)!.id;

const stock = (item: { id: string; pkg: string }, n: number, priceEachCents: number) => ({
	kind: 'stock' as const,
	itemId: item.id,
	packageId: item.pkg,
	count: n,
	priceEachCents
});

const tripLines = () => [stock(flour, 1, 333), stock(sugar, 1, 333), stock(butter, 2, 167)];

async function record(input: Partial<ExpenseInput>, now = NOW) {
	return await recordExpense(
		db,
		serverFiles(join(dir, '..')),
		{
			spentOn: '',
			amountCents: 1000,
			categoryId: null,
			payee: 'Costco',
			lines: [],
			userId: null,
			...input
		},
		{ timeZone: 'UTC', now }
	);
}

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	return expect.unreachable();
}

async function snapshot() {
	const n = async (t: SQLiteTable) => (await db.select({ n: count() }).from(t).get())!.n;
	return {
		expenses: await n(expenses),
		lines: await n(expenseLines),
		payees: await n(payees),
		items: await n(items),
		packages: await n(packages),
		movements: await n(stockMovements),
		files: existsSync(dir) ? readdirSync(dir).length : 0
	};
}

beforeEach(async () => {
	db = await openTestDb();
	dir = join(mkdtempSync(join(tmpdir(), 'cottage-expenses-')), 'receipts');
	flour = await stocked('Flour', 5);
	sugar = await stocked('Sugar', 4);
	butter = await stocked('Butter', 1);
});

afterEach(() => {
	rmSync(join(dir, '..'), { recursive: true, force: true });
});

describe('recordExpense', () => {
	it('records a simple expense as one other line', async () => {
		const { id } = await record({
			amountCents: 1250,
			payee: ' Farmers  market ',
			categoryId: await cat('Booth & event fees'),
			paymentMethod: ' Cash ',
			note: ''
		});
		const e = (await getExpense(db, id))!;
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

	it('spreads a coupon over a mixed trip and stores the amount paid as typed', async () => {
		const { id } = await record({ amountCents: 2500, adjustmentCents: -10, lines: tripLines() });
		const e = (await getExpense(db, id))!;
		expect(e.lines.map((l) => l.lineCents)).toEqual([333, 333, 334]);
		expect(e.lines.map((l) => l.allocatedCents)).toEqual([330, 330, 330]);
		expect(e.lines.every((l) => l.categoryName === 'Ingredients')).toBe(true);
		expect(e.lines[2]).toMatchObject({ itemName: 'Butter', packageLabel: '1 lb', count: 2 });
		expect(e).toMatchObject({ businessCents: 990, amountCents: 2500, adjustmentCents: -10 });

		const purchase = (await listMovements(db, butter.id))[0];
		expect(purchase.type).toBe('purchase');
		expect(purchase.unitCostCents).toBeCloseTo(330 / (2 * LB), 12);
		expect((await getItem(db, flour.id))!.onHandBase).toBeCloseTo(5 * LB);
		expect((await getItem(db, sugar.id))!.onHandBase).toBeCloseTo(4 * LB);
		expect((await getItem(db, butter.id))!.onHandBase).toBeCloseTo(2 * LB);
		expect((await getItem(db, butter.id))!.avgCostCentsPerBase).toBeCloseTo(330 / (2 * LB), 12);
	});

	it('creates a new item and package inline', async () => {
		await record({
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
		const pecans = (await findItemByName(db, 'Pecans'))!;
		expect(pecans).toMatchObject({ dimension: 'mass', displayUnit: 'lb', category: null });
		expect(pecans.onHandBase).toBeCloseTo(2 * LB);
		const [pkg] = await listPackages(db, pecans.id);
		expect(pkg.label).toBe('2 lb');
		expect(pkg.sizeBase).toBeCloseTo(2 * LB);
		const boxes = (await findItemByName(db, 'Cake boxes'))!;
		expect(boxes).toMatchObject({ kind: 'packaging', dimension: 'count', displayUnit: 'each' });
		expect(boxes.onHandBase).toBe(12);
	});

	it('reuses a live package of the same size instead of adding another', async () => {
		const line = {
			kind: 'stock' as const,
			itemId: flour.id,
			newPackage: { size: 80, unit: 'oz' as const },
			count: 1,
			priceEachCents: 400
		};
		const { id } = await record({ amountCents: 400, lines: [line] });
		expect((await listPackages(db, flour.id, { includeArchived: true })).map((p) => p.id)).toEqual([
			flour.pkg
		]);
		expect((await getExpense(db, id))!.lines[0]).toMatchObject({
			packageId: flour.pkg,
			packageLabel: '5 lb'
		});
		expect((await getItem(db, flour.id))!.onHandBase).toBeCloseTo(5 * LB);

		// An archived package of that size is not reused.
		await archivePackage(db, flour.pkg);
		await record({ amountCents: 400, lines: [{ ...line, newPackage: { size: 5, unit: 'lb' } }] });
		expect((await listPackages(db, flour.id)).map((p) => p.label)).toEqual(['5 lb']);
		expect((await listPackages(db, flour.id))[0].id).not.toBe(flour.pkg);
	});

	it('saves a receipt photo', async () => {
		const { id } = await record({ categoryId: await cat('Other'), receipt: JPEG });
		const e = (await getExpense(db, id))!;
		expect(e).toMatchObject({ receiptFile: `${id}.jpg`, receiptMime: 'image/jpeg' });
		expect(readdirSync(dir)).toEqual([`${id}.jpg`]);
	});

	it('stores a past date as the calendar day and refuses a future one', async () => {
		const { id } = await record({ spentOn: '2026-11-02', categoryId: await cat('Other') });
		expect((await getExpense(db, id))!.spentOn).toBe('2026-11-02');
		const { id: stockId } = await record({ spentOn: '2026-11-02', lines: [stock(flour, 1, 400)] });
		expect((await listMovements(db, flour.id))[0].occurredAt).toBe(
			localNoonUtc(2026, 11, 2, 'UTC')
		);
		expect((await getExpense(db, stockId))!.spentOn).toBe('2026-11-02');
		expect(
			await fieldsOf(
				async () => await record({ spentOn: '2026-11-21', categoryId: await cat('Other') })
			)
		).toEqual({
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

		async function refused(input: Partial<ExpenseInput>) {
			const before = await snapshot();
			const fields = await fieldsOf(async () => await record(input));
			expect(await snapshot()).toEqual(before);
			return fields;
		}

		it('saves lines that add up to more than the amount paid', async () => {
			const { id } = await record({
				amountCents: 800,
				adjustmentCents: -10,
				lines: [...tripLines(), pecans],
				receipt: JPEG
			});
			expect(await getExpense(db, id)).toMatchObject({ amountCents: 800, businessCents: 1000 });
		});

		it('stores the items total as the amount paid when it is left blank', async () => {
			const { id } = await record({
				amountCents: null,
				lines: [stock(flour, 1, 1234)],
				receipt: JPEG
			});
			expect(await getExpense(db, id)).toMatchObject({ amountCents: 1234, businessCents: 1234 });
		});

		it('still needs an amount when there are no lines', async () => {
			const fields = await refused({ amountCents: null, categoryId: await cat('Other') });
			expect(fields).toEqual({ amount: 'Amount must be greater than 0' });
		});

		it('refuses a discount bigger than the lines', async () => {
			const fields = await refused({
				amountCents: 2500,
				adjustmentCents: -2000,
				lines: [stock(flour, 1, 330), stock(sugar, 1, 330), { ...pecans, priceEachCents: 330 }],
				receipt: JPEG
			});
			expect(fields).toEqual({ adjustment: "Discounts can't be more than the lines" });
		});

		it('refuses a bad receipt along with every other bad field', async () => {
			expect(
				await refused({ amountCents: 2500, lines: [...tripLines(), pecans], receipt: TEXT })
			).toEqual({ receipt: 'Choose a photo (JPEG, PNG, WebP or HEIC)' });
			const fields = await refused({ payee: ' ', amountCents: 0, lines: [pecans], receipt: TEXT });
			expect(Object.keys(fields).sort()).toEqual(['amount', 'payee', 'receipt']);
		});

		it('refuses a new item named after an archived one', async () => {
			await archiveItem(
				db,
				(
					await createItem(db, {
						name: 'Walnuts',
						kind: 'ingredient',
						dimension: 'mass',
						displayUnit: 'g'
					})
				).id
			);
			const fields = await refused({
				amountCents: 2500,
				lines: [{ ...pecans, newItem: { name: ' walnuts ', itemKind: 'ingredient' } }],
				receipt: JPEG
			});
			expect(fields['lines.0.item']).toBe(ARCHIVED_NAME);
		});

		it('rolls back everything when the receipt cannot be written', async () => {
			// A data folder whose receipts folder is a file, so the write fails.
			const blocked = join(dir, '..', 'blocker');
			mkdirSync(blocked);
			writeFileSync(join(blocked, 'receipts'), 'x');
			const before = await snapshot();
			await expect(
				recordExpense(
					db,
					serverFiles(blocked),
					{
						spentOn: '',
						amountCents: 2500,
						categoryId: null,
						payee: 'New store',
						lines: [...tripLines(), pecans],
						receipt: JPEG,
						userId: null
					},
					{ timeZone: 'UTC', now: NOW }
				)
			).rejects.toThrow(/EEXIST/);
			expect(await snapshot()).toEqual(before);
			expect((await getItem(db, flour.id))!.onHandBase).toBe(0);
		});

		it('checks header and line fields', async () => {
			expect(await refused({ categoryId: null })).toEqual({ category: 'Choose a category' });
			await archiveExpenseCategory(db, await cat('Marketing'));
			expect(await refused({ categoryId: await cat('Marketing') })).toEqual({
				category: 'This category is archived'
			});
			expect(await refused({ categoryId: await cat('Other'), adjustmentCents: 50 })).toEqual({
				adjustment: 'Add items to spread tax or discounts'
			});
			const fields = await refused({
				lines: [
					{ kind: 'stock', itemId: flour.id, packageId: sugar.pkg, count: 0, priceEachCents: -1 },
					{ kind: 'stock', count: 1, priceEachCents: 1 },
					{ kind: 'other', description: ' ', categoryId: await cat('Marketing'), amountCents: -5 }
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
			await archiveItem(db, butter.id);
			expect(await refused({ lines: [stock(butter, 1, 100)] })).toEqual({
				'lines.0.item': 'This item is archived'
			});
		});
	});

	it('averages unit costs across expenses', async () => {
		await record({ spentOn: '2026-11-10', lines: [stock(flour, 1, 400)] });
		await record({ spentOn: '2026-11-12', lines: [stock(flour, 1, 600)] });
		expect((await getItem(db, flour.id))!.avgCostCentsPerBase).toBeCloseTo(
			(400 / (5 * LB) + 600 / (5 * LB)) / 2,
			12
		);
	});
});

describe('voidExpense', () => {
	it('keeps a later count and drops the purchase from the average', async () => {
		await record({ spentOn: '2026-11-10', lines: [stock(flour, 1, 400)] });
		const { id } = await record({ amountCents: 2000, lines: [stock(flour, 2, 1000)] });
		expect((await getItem(db, flour.id))!.onHandBase).toBeCloseTo(15 * LB);
		await recordCount(db, {
			occurredAt: NOW + 1000,
			userId: null,
			counts: [{ itemId: flour.id, actualBase: 4 * LB, reason: 'counted' }]
		});

		const purchase = (await listMovements(db, flour.id)).find((m) => m.type === 'purchase')!;
		expect(
			(await fieldsOf(async () => await voidMovement(db, purchase.id, 'typo', NOW))).movement
		).toBe('This came from an expense - void the expense instead');
		expect(await fieldsOf(async () => await voidExpense(db, id, '  ', NOW))).toEqual({
			reason: 'Give a reason for voiding'
		});

		await voidExpense(db, id, ' entered twice ', NOW + 2000);
		const item = (await getItem(db, flour.id))!;
		expect(item.onHandBase).toBeCloseTo(4 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(400 / (5 * LB), 12);
		expect(await getExpense(db, id)).toMatchObject({ voided: true, voidReason: 'entered twice' });
		expect(
			(await listMovements(db, flour.id, { includeVoided: true })).find((m) => m.id === purchase.id)
		).toMatchObject({ voided: true, voidReason: 'entered twice' });

		await voidExpense(db, id, 'again', NOW + 3000);
		expect((await getExpense(db, id))!.voidReason).toBe('entered twice');
	});
});

describe('correcting an expense', () => {
	const DAY = 24 * 60 * 60 * 1000;

	async function correct(id: string, input: Partial<ExpenseInput>, reason = 'Wrong amount') {
		return await record({ ...input, replaces: { id, reason } }, NOW + DAY);
	}

	it('saves the new expense and voids the original with the reason', async () => {
		const { id: original } = await record({ amountCents: 1000, lines: [stock(flour, 2, 500)] });
		const { id } = await correct(original, { amountCents: 800, lines: [stock(flour, 2, 400)] });
		expect(id).not.toBe(original);
		expect(await getExpense(db, original)).toMatchObject({
			voided: true,
			voidReason: 'Wrong amount'
		});
		expect(await getExpense(db, id)).toMatchObject({ voided: false, amountCents: 800 });
		const item = (await getItem(db, flour.id))!;
		expect(item.onHandBase).toBeCloseTo(10 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(800 / (10 * LB), 12);
		expect((await listMovements(db, flour.id)).filter((m) => m.type === 'purchase')).toHaveLength(
			1
		);
	});

	it('keeps a later count and uses the corrected price', async () => {
		const { id: original } = await record({
			spentOn: '2026-11-01',
			amountCents: 1000,
			lines: [stock(butter, 10, 100)]
		});
		await recordCount(db, {
			occurredAt: localNoonUtc(2026, 11, 5, 'UTC'),
			userId: null,
			// A count equal to what is expected writes no row, so count 1 lb short.
			counts: [{ itemId: butter.id, actualBase: 9 * LB, reason: 'counted' }]
		});
		await correct(original, {
			spentOn: '2026-11-01',
			amountCents: 720,
			lines: [stock(butter, 8, 90)]
		});
		const item = (await getItem(db, butter.id))!;
		// The count is absolute, so the corrected purchase does not shift it.
		expect(item.onHandBase).toBeCloseTo(9 * LB);
		expect(item.avgCostCentsPerBase).toBeCloseTo(720 / (8 * LB), 12);
		const purchases = (await listMovements(db, butter.id)).filter((m) => m.type === 'purchase');
		expect(purchases).toHaveLength(1);
		expect(purchases[0].occurredAt).toBe(localNoonUtc(2026, 11, 1, 'UTC'));
	});

	it('takes the corrected quantity when there is no count', async () => {
		const { id: original } = await record({
			spentOn: '2026-11-01',
			amountCents: 1000,
			lines: [stock(butter, 10, 100)]
		});
		expect((await getItem(db, butter.id))!.onHandBase).toBeCloseTo(10 * LB);
		await correct(original, {
			spentOn: '2026-11-01',
			amountCents: 720,
			lines: [stock(butter, 8, 90)]
		});
		expect((await getItem(db, butter.id))!.onHandBase).toBeCloseTo(8 * LB);
		expect((await getItem(db, butter.id))!.avgCostCentsPerBase).toBeCloseTo(720 / (8 * LB), 12);
	});

	it('needs a reason and changes nothing without one', async () => {
		const { id: original } = await record({ categoryId: await cat('Other') });
		const before = await snapshot();
		expect(
			await fieldsOf(async () => await correct(original, { categoryId: await cat('Other') }, '  '))
		).toEqual({
			replaceReason: 'Give a reason for the correction'
		});
		expect(await snapshot()).toEqual(before);
		expect((await getExpense(db, original))!.voided).toBe(false);
	});

	it('refuses to replace an expense that was already voided', async () => {
		const { id: original } = await record({ categoryId: await cat('Other') });
		await voidExpense(db, original, 'duplicate', NOW);
		const before = await snapshot();
		expect(
			await fieldsOf(async () => await correct(original, { categoryId: await cat('Other') }))
		).toEqual({
			replaces: 'This expense was already voided'
		});
		expect(await snapshot()).toEqual(before);
		expect((await getExpense(db, original))!.voidReason).toBe('duplicate');
	});

	it('leaves the original alone when the new expense is invalid', async () => {
		const { id: original } = await record({ amountCents: 1000, lines: [stock(flour, 2, 500)] });
		const before = await snapshot();
		expect(
			await fieldsOf(
				async () => await correct(original, { amountCents: 0, lines: [stock(flour, 2, 400)] })
			)
		).toEqual({ amount: 'Amount must be greater than 0' });
		expect(await snapshot()).toEqual(before);
		expect((await getExpense(db, original))!.voided).toBe(false);
		expect((await getItem(db, flour.id))!.onHandBase).toBeCloseTo(10 * LB);
	});

	it('carries the receipt over unless a new photo is given', async () => {
		const { id: original } = await record({ categoryId: await cat('Other'), receipt: JPEG });
		const { id } = await correct(original, { amountCents: 900, categoryId: await cat('Other') });
		expect(await getExpense(db, id)).toMatchObject({
			receiptFile: `${id}.jpg`,
			receiptMime: 'image/jpeg'
		});
		expect(readdirSync(dir).sort()).toEqual([`${id}.jpg`, `${original}.jpg`].sort());
		expect(Array.from(readFileSync(join(dir, `${id}.jpg`)))).toEqual(Array.from(JPEG));

		const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
		const { id: again } = await correct(id, {
			amountCents: 900,
			categoryId: await cat('Other'),
			receipt: PNG
		});
		expect(await getExpense(db, again)).toMatchObject({
			receiptFile: `${again}.png`,
			receiptMime: 'image/png'
		});
	});
});

describe('reading', () => {
	it('remembers the last price per package and payee', async () => {
		const first = await record({
			spentOn: '2026-11-10',
			payee: 'Costco',
			lines: [stock(flour, 1, 400)]
		});
		const { id: walmart } = await record({
			spentOn: '2026-11-12',
			payee: 'Walmart',
			lines: [stock(flour, 1, 450)]
		});
		const costco = (await getExpense(db, first.id))!.payee.id;
		const walmartPayee = (await getExpense(db, walmart))!.payee.id;
		const hint = async (payeeId: string | null) =>
			(await lastPrices(db)).find((p) => p.packageId === flour.pkg && p.payeeId === payeeId)
				?.priceEachCents;
		expect(await hint(costco)).toBe(400);
		expect(await hint(walmartPayee)).toBe(450);
		expect(await hint(null)).toBe(450);
		await voidExpense(db, walmart, 'wrong', NOW);
		expect(await hint(null)).toBe(400);
		expect(await hint(walmartPayee)).toBeUndefined();
	});

	it('uses the later entry when two purchases share a day', async () => {
		await record({ lines: [stock(flour, 1, 400)] });
		await record({ lines: [stock(flour, 1, 425)] });
		expect((await lastPrices(db)).find((p) => p.payeeId === null)!.priceEachCents).toBe(425);
	});

	it('totals business spending by category, skipping voided expenses', async () => {
		await record({
			amountCents: 1250,
			payee: 'Farmers market',
			categoryId: await cat('Booth & event fees')
		});
		await record({ amountCents: 2500, adjustmentCents: -10, lines: tripLines() });
		const { id: voided } = await record({ amountCents: 700, categoryId: await cat('Other') });
		await voidExpense(db, voided, 'duplicate', NOW);
		await record({ spentOn: '2026-10-31', amountCents: 900, categoryId: await cat('Other') });

		expect(await expenseTotals(db, { from: '2026-11-01', to: '2026-11-30' })).toEqual({
			businessCents: 2240,
			byCategory: [
				{ categoryId: await cat('Ingredients'), name: 'Ingredients', cents: 990 },
				{ categoryId: await cat('Booth & event fees'), name: 'Booth & event fees', cents: 1250 }
			]
		});
		expect((await expenseTotals(db, { from: '2026-10-31', to: '2026-10-31' })).businessCents).toBe(
			900
		);
	});

	it('lists a month newest first', async () => {
		const a = await record({
			spentOn: '2026-11-03',
			categoryId: await cat('Other'),
			receipt: JPEG
		});
		const b = await record({
			spentOn: '2026-11-05',
			amountCents: 1500,
			lines: [
				stock(flour, 1, 400),
				{
					kind: 'other',
					description: 'Flyers',
					categoryId: await cat('Marketing'),
					amountCents: 600
				}
			]
		});
		const c = await record({ spentOn: '2026-11-05', categoryId: await cat('Other') });
		await record({ spentOn: '2026-10-30', categoryId: await cat('Other') });
		await voidExpense(db, c.id, 'oops', NOW);

		const rows = await listExpenses(db, { from: '2026-11-01', to: '2026-11-30' });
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
		const all = await listExpenses(db, {
			from: '2026-11-01',
			to: '2026-11-30',
			includeVoided: true
		});
		expect(all.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
		expect(all[0].voided).toBe(true);
	});

	it('lists expenses between two dates', async () => {
		const a = await record({ spentOn: '2026-10-30', categoryId: await cat('Other') });
		const b = await record({ spentOn: '2026-11-05', categoryId: await cat('Other') });
		await record({ spentOn: '2026-11-19', categoryId: await cat('Other') });
		const rows = await listExpenses(db, { from: '2026-10-30', to: '2026-11-10' });
		expect(rows.map((r) => r.id)).toEqual([b.id, a.id]);
		expect(rows[0]).toMatchObject({ itemCount: 1, matchCents: null });
	});

	it('searches payee, item, product, description and note', async () => {
		const mugs = await createProduct(db, {
			name: 'Zebramug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const byPayee = await record({ payee: 'Quuxmart', categoryId: await cat('Other') });
		const byItem = await record({ amountCents: 500, lines: [stock(flour, 1, 500)] });
		const byProduct = await record({
			amountCents: 200,
			lines: [{ kind: 'resale', productId: mugs.id, count: 1, priceEachCents: 200 }]
		});
		const byDesc = await record({
			amountCents: 300,
			lines: [
				{
					kind: 'other',
					description: 'Flamingo flyers',
					categoryId: await cat('Marketing'),
					amountCents: 300
				}
			]
		});
		const byNote = await record({ note: 'for the Gnomefest', categoryId: await cat('Other') });
		const range = { from: '2026-11-01', to: '2026-11-30' };
		const ids = async (q: string) => (await listExpenses(db, { ...range, q })).map((r) => r.id);
		expect(await ids('QUUX')).toEqual([byPayee.id]);
		expect(await ids('flour')).toEqual([byItem.id]);
		expect(await ids('zebra')).toEqual([byProduct.id]);
		expect(await ids('flamingo')).toEqual([byDesc.id]);
		expect(await ids('gnomefest')).toEqual([byNote.id]);
		expect(await ids('nothing here')).toEqual([]);
	});

	it('filters by category and gives the matching lines’ amount', async () => {
		const e = await record({
			amountCents: 3000,
			lines: [
				stock(flour, 1, 2000),
				{
					kind: 'other',
					description: 'Boxes',
					categoryId: await cat('Packaging'),
					amountCents: 1000
				}
			]
		});
		await record({ categoryId: await cat('Marketing') });
		const range = { from: '2026-11-01', to: '2026-11-30' };
		const rows = await listExpenses(db, { ...range, categoryId: await cat('Ingredients') });
		expect(rows.map((r) => r.id)).toEqual([e.id]);
		expect(rows[0]).toMatchObject({ matchCents: 2000, businessCents: 3000, itemCount: 2 });
		const total = (await expenseTotals(db, range)).byCategory.find(
			(c) => c.name === 'Ingredients'
		)!.cents;
		expect(rows.reduce((n, r) => n + (r.matchCents ?? 0), 0)).toBe(total);
	});

	it('links purchase rows to their expense', async () => {
		const { id } = await record({ amountCents: 2500, payee: 'Costco', lines: tripLines() });
		const m = (await listMovements(db, butter.id))[0];
		const sources = await purchaseSources(db, [m.id, 'unknown']);
		expect(sources.get(m.id)).toEqual({ expenseId: id, payeeName: 'Costco' });
		expect(sources.size).toBe(1);
		expect((await purchaseSources(db, [])).size).toBe(0);
		expect(await getExpense(db, 'missing')).toBeNull();
	});
});

describe('packages that need a size', () => {
	async function switched() {
		const item = await createItem(db, {
			name: 'Rosewater',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'cup'
		});
		const pkg = (await addPackage(db, item.id, { size: 1, unit: 'cup' })).id;
		await changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		return { id: item.id, pkg };
	}

	it('asks for the size when none comes with the package', async () => {
		const r = await switched();
		expect(
			(await fieldsOf(async () => await record({ lines: [stock(r, 1, 300)] })))['lines.0.package']
		).toBe("Enter this package's size");
	});

	it('sets the size, clears the flag and stocks count times the size', async () => {
		const r = await switched();
		await record({
			lines: [{ ...stock(r, 2, 300), newPackage: { size: 500, unit: 'g' } }]
		});
		const pkg = (await listPackages(db, r.id)).find((p) => p.id === r.pkg)!;
		expect(pkg.sizeBase).toBe(500);
		expect(pkg.needsSize).toBe(false);
		expect(pkg.label).toBe('500 g');
		expect((await getItem(db, r.id))!.onHandBase).toBe(1000);
	});

	it('a correction to a line from before the switch says it cannot change', async () => {
		const item = await createItem(db, {
			name: 'Rosewater',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'ml'
		});
		const pkg = (await addPackage(db, item.id, { size: 500, unit: 'ml' })).id;
		const { id } = await record({
			spentOn: '2026-11-18',
			lines: [stock({ id: item.id, pkg }, 1, 300)]
		});
		await changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		const line = {
			...stock({ id: item.id, pkg }, 1, 300),
			newPackage: { size: 500, unit: 'g' as const }
		};
		const before = await snapshot();
		expect(
			await fieldsOf(
				async () =>
					await record({ spentOn: '2026-11-18', lines: [line], replaces: { id, reason: 'Typo' } })
			)
		).toEqual({
			spentOn:
				"Rosewater was switched to weight on Nov 20, 2026, so lines for it dated before then can't change."
		});
		expect(await snapshot()).toEqual(before);
		expect((await getExpense(db, id))!.voided).toBe(false);
	});

	it('a new expense dated before the switch shows the standard advice on its date', async () => {
		const r = await switched();
		const line = { ...stock(r, 1, 300), newPackage: { size: 500, unit: 'g' as const } };
		const before = await snapshot();
		expect(
			await fieldsOf(async () => await record({ spentOn: '2026-11-18', lines: [line] }))
		).toEqual({
			spentOn: 'Rosewater was switched to weight on Nov 20, 2026. Use a later date.'
		});
		expect(await snapshot()).toEqual(before);
	});

	it('does not match a same-size package that still needs a size', async () => {
		// 500 ml is the stale size; a new 500 g must not be taken for it.
		const item = await createItem(db, {
			name: 'Vanilla',
			kind: 'ingredient',
			dimension: 'volume',
			displayUnit: 'ml'
		});
		const stale = await addPackage(db, item.id, { size: 500, unit: 'ml' });
		await changeMeasure(db, item.id, { dimension: 'mass' }, null, NOW - 3_600_000);
		const { id } = await record({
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
		const line = (await getExpense(db, id))!.lines[0];
		expect(line.packageId).not.toBe(stale.id);
		expect((await listPackages(db, item.id)).find((p) => p.id === stale.id)!.needsSize).toBe(true);
	});
});

describe('barcodes on lines', () => {
	it('an unknown barcode on a new package is remembered on save', async () => {
		const { id } = await record({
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
		const line = (await getExpense(db, id))!.lines[0];
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(line.packageId);
		expect(line.packageId).not.toBe(flour.pkg);
	});

	it('a barcode on an existing package line attaches to it', async () => {
		await record({
			amountCents: 500,
			lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
		});
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(flour.pkg);
	});

	it('a code already on the same package is fine', async () => {
		await attachBarcode(db, flour.pkg, '036000291452');
		await record({
			amountCents: 500,
			lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
		});
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(flour.pkg);
	});

	it('a barcode owned by another package is refused and nothing is saved', async () => {
		await attachBarcode(db, sugar.pkg, '036000291452');
		const before = await snapshot();
		const fields = await fieldsOf(
			async () =>
				await record({
					amountCents: 500,
					lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
				})
		);
		expect(fields['lines.0.barcode']).toMatch(/^This barcode is already on /);
		expect(await snapshot()).toEqual(before);
	});

	it('a new package cannot take an owned code', async () => {
		await attachBarcode(db, flour.pkg, '036000291452');
		const fields = await fieldsOf(
			async () =>
				await record({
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

	it('the same barcode on two lines is refused', async () => {
		const fields = await fieldsOf(
			async () =>
				await record({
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

	it('a bad barcode is refused', async () => {
		const fields = await fieldsOf(
			async () =>
				await record({
					amountCents: 500,
					lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291453'] }]
				})
		);
		expect(fields['lines.0.barcode']).toBe(BAD_BARCODE);
	});

	it('a voided expense keeps its barcodes', async () => {
		const { id } = await record({
			amountCents: 500,
			lines: [{ ...stock(flour, 1, 500), barcodes: ['036000291452'] }]
		});
		await voidExpense(db, id, 'oops', NOW);
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(flour.pkg);
	});

	it('refuses a made item on an expense line', async () => {
		const cookies = await createItem(db, {
			name: 'Cookies',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		});
		const fields = await fieldsOf(
			async () =>
				await record({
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
	const prod = async (id: string) =>
		(await db.select().from(products).where(eq(products.id, id)).get())!;

	it('a resale line adds fresh stock at its allocated cost', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		// 10 mugs at $2.00 plus $2.00 tax spread onto the line: $22.00 for 10 = 220 cents each.
		const { id } = await record({
			amountCents: 2200,
			adjustmentCents: 200,
			lines: [resale(mugs.id, 10, 200)]
		});
		const line = (await getExpense(db, id))!.lines[0];
		expect(line).toMatchObject({ kind: 'resale', count: 10, allocatedCents: 2200 });
		const rows = await db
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
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 10, avgCostCents: 220 });
	});

	it('voiding the expense removes it', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		await addStockByHand(db, {
			productId: mugs.id,
			qty: 2,
			unitCostCents: 100,
			frozen: false,
			occurredAt: NOW - 1000,
			userId: null
		});
		const { id } = await record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		expect((await prod(mugs.id)).freshQty).toBe(12);
		await voidExpense(db, id, 'Wrong', NOW);
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 2, avgCostCents: 100 });
	});

	it('a correction re-records the stock', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const first = await record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		await record({
			amountCents: 1500,
			lines: [resale(mugs.id, 5, 300)],
			replaces: { id: first.id, reason: 'Miscounted' }
		});
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 5, avgCostCents: 300 });
	});

	const sellMugs = async (productId: string, qty: number) =>
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt: NOW + 500,
			eventId: null,
			paymentTypeId: (await listPaymentTypes(db))[0].id,
			cashReceivedCents: null,
			saleDiscount: null,
			lines: [{ kind: 'product', productId, qty, discount: null }],
			userId: null
		});

	it('voiding a resale expense that takes stock below zero flags Needs a count', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const { id } = await record({ amountCents: 2000, lines: [resale(mugs.id, 4, 500)] });
		await sellMugs(mugs.id, 3);
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 1, needsCountAt: null });
		await voidExpense(db, id, 'Wrong', NOW + 1000);
		expect(await prod(mugs.id)).toMatchObject({ freshQty: -3, needsCountAt: NOW + 1000 });
	});

	it('a correction to fewer than were sold flags Needs a count', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const first = await record({ amountCents: 2000, lines: [resale(mugs.id, 4, 500)] });
		await sellMugs(mugs.id, 3);
		// A correction voids and re-adds in one step: it flags only for where stock ends up.
		const second = await record(
			{
				amountCents: 1500,
				lines: [resale(mugs.id, 3, 500)],
				replaces: { id: first.id, reason: 'Miscounted' }
			},
			NOW + 1000
		);
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 0, needsCountAt: null });
		await record(
			{
				amountCents: 1000,
				lines: [resale(mugs.id, 2, 500)],
				replaces: { id: second.id, reason: 'Miscounted again' }
			},
			NOW + 2000
		);
		expect(await prod(mugs.id)).toMatchObject({ freshQty: -1, needsCountAt: NOW + 2000 });
	});

	it('correcting an expense whose resale product was archived since still saves', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		const first = await record({ amountCents: 2000, lines: [resale(mugs.id, 10, 200)] });
		await archiveProduct(db, mugs.id);
		await record({
			amountCents: 1500,
			lines: [resale(mugs.id, 5, 300)],
			replaces: { id: first.id, reason: 'Miscounted' }
		});
		expect(await prod(mugs.id)).toMatchObject({ freshQty: 5, avgCostCents: 300 });
		// A new expense still can't buy an archived product.
		expect(
			await fieldsOf(
				async () => await record({ amountCents: 500, lines: [resale(mugs.id, 1, 500)] })
			)
		).toEqual({
			'lines.0.product': 'Choose a product'
		});
	});

	it('refuses an unknown product or a bad count', async () => {
		const mugs = await createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: true,
			forSale: true
		});
		expect(
			await fieldsOf(
				async () => await record({ amountCents: 500, lines: [resale('nope', 1, 500)] })
			)
		).toEqual({
			'lines.0.product': 'Choose a product'
		});
		expect(
			await fieldsOf(
				async () => await record({ amountCents: 500, lines: [resale(mugs.id, 1.5, 500)] })
			)
		).toEqual({ 'lines.0.count': 'Count must be a whole number of 1 or more' });
	});
});

describe('tagged to an event or order', () => {
	const newOrder = async () =>
		await createOrder(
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

	it('stores the order and returns it', async () => {
		const o = await newOrder();
		const { id } = await record({ categoryId: await cat('Packaging'), orderId: o.id });
		expect(await getExpense(db, id)).toMatchObject({ orderId: o.id, eventId: null });
	});

	it('stores the event and returns it', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-20' });
		const { id } = await record({ categoryId: await cat('Booth & event fees'), eventId: ev.id });
		expect(await getExpense(db, id)).toMatchObject({ eventId: ev.id, orderId: null });
	});

	it('is untagged by default', async () => {
		const { id } = await record({ categoryId: await cat('Packaging') });
		expect(await getExpense(db, id)).toMatchObject({ eventId: null, orderId: null });
	});

	it('refuses an unknown event or order and writes nothing', async () => {
		const before = await snapshot();
		expect(
			await fieldsOf(
				async () => await record({ categoryId: await cat('Packaging'), eventId: 'nope' })
			)
		).toEqual({
			eventId: 'Event not found'
		});
		expect(
			await fieldsOf(
				async () => await record({ categoryId: await cat('Packaging'), orderId: 'nope' })
			)
		).toEqual({
			orderId: 'Order not found'
		});
		expect(await snapshot()).toEqual(before);
	});

	it('a correction keeps the tag it is given', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: '2026-11-20' });
		const first = (await record({ categoryId: await cat('Booth & event fees'), eventId: ev.id }))
			.id;
		const second = (
			await record({
				categoryId: await cat('Booth & event fees'),
				amountCents: 1200,
				eventId: ev.id,
				replaces: { id: first, reason: 'Typo' }
			})
		).id;
		expect(await getExpense(db, second)).toMatchObject({ eventId: ev.id, amountCents: 1200 });
	});
});
