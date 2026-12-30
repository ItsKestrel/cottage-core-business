import { and, asc, desc, eq, gte, inArray, isNull, lte, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	expenseCategories,
	expenseLines,
	expenses,
	events,
	items,
	orders,
	packages,
	payees,
	products,
	stockMovements
} from '../db/schema';
import { BAD_BARCODE, normalizeBarcode } from '../../barcodes';
import { ValidationError } from '../errors';
import { businessDate } from '../../dates';
import { summarizeExpense } from '../../expense-math';
import { UNITS, UnitConversionError, toBase, type UnitId } from '../../units';
import { attachBarcode, barcodeOwnerMessage } from '../inventory/barcodes';
import { parseOccurredAt } from '../inventory/form';
import {
	ARCHIVED_NAME,
	addPackage,
	createItem,
	getItem,
	nameKey,
	setPackageSize,
	type BoughtKind
} from '../inventory/items';
import { recordPurchase, switchedBefore, voidPurchases } from '../inventory/ledger';
import { flagIfShort, recordPurchaseStock, voidProductMovementsFor } from '../products/stock';
import { cascadeCosts, type CascadeResult } from '../kitchen/cascade';
import { categoryForKind } from './categories';
import { findOrCreatePayee, type Payee } from './payees';
import { copyReceipt, sniffReceipt, writeReceipt } from './receipts';
import type { Files } from '../files';
import { mapSeq } from '../async';
import { clock, newId } from '../action-scope';

export type StockLineInput = {
	kind: 'stock';
	itemId?: string;
	newItem?: { name: string; itemKind: BoughtKind };
	packageId?: string;
	newPackage?: { size: number; unit: UnitId };
	count: number;
	priceEachCents: number;
	/** Scanned codes to remember on this line's package once the expense saves. */
	barcodes?: string[];
};

export type OtherLineInput = {
	kind: 'other';
	description: string;
	categoryId: string;
	amountCents: number;
};

/** A product bought to resell: it adds fresh stock at the line's cost, split over the count. */
export type ResaleLineInput = {
	kind: 'resale';
	productId: string;
	count: number;
	priceEachCents: number;
};

export type ExpenseInput = {
	/** YYYY-MM-DD; '' means today. */
	spentOn: string;
	/** Amount paid. With lines, null means "the items total". */
	amountCents: number | null;
	/** Used only when lines is empty. */
	categoryId: string | null;
	payee: string;
	paymentMethod?: string;
	note?: string;
	adjustmentCents?: number;
	lines: (StockLineInput | OtherLineInput | ResaleLineInput)[];
	receipt?: Uint8Array | null;
	userId: string | null;
	/** Correcting an earlier expense: it is voided with this reason in the same save. */
	replaces?: { id: string; reason: string };
	/** What it was spent for: an event or an order (at most one). */
	eventId?: string | null;
	orderId?: string | null;
};

export type ExpenseLineDetail = {
	id: string;
	kind: 'stock' | 'other' | 'resale';
	categoryId: string;
	categoryName: string;
	description: string | null;
	itemId: string | null;
	itemName: string | null;
	packageId: string | null;
	packageLabel: string | null;
	productId: string | null;
	productName: string | null;
	count: number | null;
	priceEachCents: number | null;
	lineCents: number;
	allocatedCents: number;
};

export type ExpenseDetail = {
	id: string;
	spentOn: string;
	amountCents: number;
	adjustmentCents: number;
	businessCents: number;
	payee: Payee;
	paymentMethod: string | null;
	note: string | null;
	receiptFile: string | null;
	receiptMime: string | null;
	voided: boolean;
	voidReason: string | null;
	eventId: string | null;
	orderId: string | null;
	createdBy: string | null;
	lines: ExpenseLineDetail[];
};

export type ExpenseRow = {
	id: string;
	spentOn: string;
	payeeName: string;
	amountCents: number;
	businessCents: number;
	/** One name, or "N categories". */
	categoryText: string;
	/** Number of lines. */
	itemCount: number;
	/** With a category filter: the allocatedCents of the lines in that category; otherwise null. */
	matchCents: number | null;
	hasReceipt: boolean;
	voided: boolean;
	createdBy: string | null;
};

const KINDS: BoughtKind[] = ['ingredient', 'packaging', 'supply'];
const ITEM_EXISTS = 'An item with this name already exists';
/** Two package sizes in base units this close are the same size. */
const SAME_SIZE = 1e-9;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clean = (s: string | undefined) => s?.trim().replace(/\s+/g, ' ') || null;
const pad = (n: number) => String(n).padStart(2, '0');

/** A line after validation, ready to write. */
type PlannedLine = {
	kind: 'stock' | 'other' | 'resale';
	categoryId: string;
	description: string | null;
	lineCents: number;
	resale?: { productId: string; count: number; priceEachCents: number };
	stock?: {
		itemId: string | null;
		newItem: { name: string; kind: BoughtKind; unit: UnitId } | null;
		packageId: string | null;
		newPackage: { size: number; unit: UnitId } | null;
		/** The size to give a chosen package that lost its size in a measure switch. */
		resize: { size: number; unit: UnitId } | null;
		sizeBase: number;
		count: number;
		priceEachCents: number;
		barcodes: string[];
	};
};

async function checkCategory(db: CoreDb, id: string | null): Promise<string | null> {
	if (!id) return 'Choose a category';
	const row = await db
		.select({ archivedAt: expenseCategories.archivedAt })
		.from(expenseCategories)
		.where(eq(expenseCategories.id, id))
		.get();
	if (!row) return 'Choose a category';
	return row.archivedAt !== null ? 'This category is archived' : null;
}

async function planStockLine(
	db: CoreDb,
	line: StockLineInput,
	key: (field: string) => string,
	errors: Record<string, string>,
	newNames: Set<string>,
	seenCodes: Set<string>
): Promise<PlannedLine | null> {
	let kind: BoughtKind | null = null;
	let units: Parameters<typeof toBase>[2] | null = null;
	let newItem: NonNullable<PlannedLine['stock']>['newItem'] = null;
	if (line.itemId) {
		const item = await getItem(db, line.itemId);
		if (!item) errors[key('item')] = 'Choose an item';
		else if (item.archived) errors[key('item')] = 'This item is archived';
		else {
			if (item.kind === 'made') errors[key('item')] = 'Choose an item';
			else {
				kind = item.kind;
				units = item;
			}
		}
	} else if (line.newItem) {
		const name = clean(line.newItem.name) ?? '';
		const k = nameKey(name);
		const dupe =
			name.length > 0 &&
			(await db
				.select({ archivedAt: items.archivedAt })
				.from(items)
				.where(eq(items.nameKey, k))
				.get());
		if (name.length < 1 || name.length > 80)
			errors[key('item')] = 'Name must be 1 to 80 characters';
		else if (dupe) errors[key('item')] = dupe.archivedAt !== null ? ARCHIVED_NAME : ITEM_EXISTS;
		else if (newNames.has(k)) errors[key('item')] = 'This new item is already on another line';
		else if (!KINDS.includes(line.newItem.itemKind))
			errors[key('item')] = 'Choose ingredient, packaging or supply';
		else {
			newNames.add(k);
			kind = line.newItem.itemKind;
		}
	} else {
		errors[key('item')] = 'Choose an item';
	}

	let packageId: string | null = null;
	let newPackage: { size: number; unit: UnitId } | null = null;
	let sizeBase = 0;
	let resize: { size: number; unit: UnitId } | null = null;
	if (line.packageId) {
		const pkg = line.itemId
			? await db
					.select({ sizeBase: packages.sizeBase, needsSize: packages.needsSize })
					.from(packages)
					.where(and(eq(packages.id, line.packageId), eq(packages.itemId, line.itemId)))
					.get()
			: undefined;
		if (!pkg) errors[key('package')] = 'Choose a package for this item';
		else if (pkg.needsSize) {
			// Its stored size is stale, so the purchase must say what size it bought.
			const given = line.newPackage;
			if (!given) errors[key('package')] = "Enter this package's size";
			else if (!(isNum(given.size) && given.size > 0))
				errors[key('package')] = 'Size must be greater than 0';
			else if (!Object.hasOwn(UNITS, given.unit)) errors[key('package')] = 'Choose a unit';
			else {
				packageId = line.packageId;
				resize = { size: given.size, unit: given.unit };
				if (units) {
					try {
						sizeBase = toBase(given.size, given.unit, units);
					} catch (e) {
						if (!(e instanceof UnitConversionError)) throw e;
						errors[key('package')] = e.message;
					}
				}
			}
		} else {
			packageId = line.packageId;
			sizeBase = pkg.sizeBase;
		}
	} else if (line.newPackage) {
		const { size, unit } = line.newPackage;
		if (!(isNum(size) && size > 0)) errors[key('package')] = 'Size must be greater than 0';
		else if (!Object.hasOwn(UNITS, unit)) errors[key('package')] = 'Choose a unit';
		else {
			newPackage = { size, unit };
			if (line.newItem && kind) {
				newItem = { name: clean(line.newItem.name)!, kind, unit };
				units = {
					dimension: UNITS[unit].dimension,
					gramsPerMl: null,
					gramsPerEach: null,
					basePerBatch: null
				};
			}
			if (units) {
				try {
					sizeBase = toBase(size, unit, units);
				} catch (e) {
					if (!(e instanceof UnitConversionError)) throw e;
					errors[key('package')] = e.message;
				}
			}
			// A "new" size the item already has (say 80 oz for a 5 lb bag) is that package.
			const same =
				line.itemId && sizeBase > 0
					? (
							await db
								.select({ id: packages.id, sizeBase: packages.sizeBase })
								.from(packages)
								.where(
									and(
										eq(packages.itemId, line.itemId),
										isNull(packages.archivedAt),
										eq(packages.needsSize, false)
									)
								)
								.all()
						).find((p) => Math.abs(p.sizeBase - sizeBase) <= SAME_SIZE)
					: undefined;
			if (same) {
				packageId = same.id;
				newPackage = null;
			}
		}
	} else {
		errors[key('package')] = 'Choose a package for this item';
	}

	const barcodes: string[] = [];
	for (const raw of line.barcodes ?? []) {
		const code = typeof raw === 'string' ? normalizeBarcode(raw) : null;
		if (!code) {
			errors[key('barcode')] = BAD_BARCODE;
			break;
		}
		if (barcodes.includes(code)) continue;
		if (seenCodes.has(code)) {
			errors[key('barcode')] = 'This barcode is on two lines';
			break;
		}
		// A line with no resolved package (a new one) can't own any already-owned code.
		const owner = await barcodeOwnerMessage(db, code, packageId ?? undefined);
		if (owner) {
			errors[key('barcode')] = owner;
			break;
		}
		barcodes.push(code);
	}
	for (const code of barcodes) seenCodes.add(code);

	if (!(isNum(line.count) && line.count > 0)) errors[key('count')] = 'Count must be greater than 0';
	if (!(isInt(line.priceEachCents) && line.priceEachCents >= 0))
		errors[key('price')] = 'Price must be 0 or more';

	if (!kind || sizeBase <= 0 || errors[key('count')] || errors[key('price')]) return null;
	return {
		kind: 'stock',
		categoryId: (await categoryForKind(db, kind)).id,
		description: null,
		lineCents: Math.round(line.count * line.priceEachCents),
		stock: {
			itemId: line.itemId ?? null,
			newItem,
			packageId,
			newPackage,
			resize,
			sizeBase,
			count: line.count,
			priceEachCents: line.priceEachCents,
			barcodes
		}
	};
}

/** Resale lines are filed under the built-in Other category. */
const RESALE_CATEGORY = 'cat-other';
const COUNT_ERROR = 'Count must be a whole number of 1 or more';

async function planResaleLine(
	db: CoreDb,
	line: ResaleLineInput,
	key: (field: string) => string,
	errors: Record<string, string>,
	correcting: Set<string>
): Promise<PlannedLine | null> {
	const product = line.productId
		? await db
				.select({ archivedAt: products.archivedAt })
				.from(products)
				.where(eq(products.id, line.productId))
				.get()
		: undefined;
	// An archived product is still fine on a correction of the expense that bought it.
	if (!product || (product.archivedAt !== null && !correcting.has(line.productId)))
		errors[key('product')] = 'Choose a product';
	if (!(isInt(line.count) && line.count >= 1)) errors[key('count')] = COUNT_ERROR;
	if (!(isInt(line.priceEachCents) && line.priceEachCents >= 0))
		errors[key('price')] = 'Price must be 0 or more';
	if (errors[key('product')] || errors[key('count')] || errors[key('price')]) return null;
	return {
		kind: 'resale',
		categoryId: RESALE_CATEGORY,
		description: null,
		lineCents: line.count * line.priceEachCents,
		resale: { productId: line.productId, count: line.count, priceEachCents: line.priceEachCents }
	};
}

async function planOtherLine(
	db: CoreDb,
	line: OtherLineInput,
	key: (field: string) => string,
	errors: Record<string, string>
): Promise<PlannedLine | null> {
	const description = clean(line.description);
	if (!description) errors[key('description')] = 'Enter a description';
	else if (description.length > 120)
		errors[key('description')] = 'Description must be 120 characters or less';
	const categoryError = await checkCategory(db, line.categoryId);
	if (categoryError) errors[key('category')] = categoryError;
	if (!(isInt(line.amountCents) && line.amountCents >= 0))
		errors[key('amount')] = 'Amount must be 0 or more';
	if (!description || description.length > 120 || categoryError || errors[key('amount')])
		return null;
	return { kind: 'other', categoryId: line.categoryId, description, lineCents: line.amountCents };
}

/** Re-keys a service's field errors onto one form field, keeping the message. */
async function rekey<T>(field: string, fn: () => T | Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		throw new ValidationError({ [field]: Object.values(e.fields)[0] ?? e.message });
	}
}

/** Validates everything, then writes the expense, its lines, stock and receipt in one transaction. */
export async function recordExpense(
	db: CoreDb,
	files: Files,
	input: ExpenseInput,
	opts: {
		timeZone: string;
		now?: number;
		/** Takes a date after today, such as a booth fee paid ahead of the event. */
		allowFuture?: boolean;
	}
): Promise<{ id: string; cascade: CascadeResult }> {
	const now = opts.now ?? clock();
	const errors: Record<string, string> = {};

	const spentOnInput = input.spentOn?.trim() ?? '';
	let occurredAt = now;
	let spentOn = spentOnInput;
	// Correcting an expense dated ahead (a booth fee paid before its event) may keep a future date.
	const today = businessDate(new Date(now), opts.timeZone);
	const todayText = `${today.year}-${pad(today.month)}-${pad(today.day)}`;
	const correctingFuture =
		!!input.replaces?.id &&
		((
			await db
				.select({ spentOn: expenses.spentOn })
				.from(expenses)
				.where(eq(expenses.id, input.replaces.id))
				.get()
		)?.spentOn ?? '') > todayText;
	try {
		occurredAt = parseOccurredAt(spentOnInput, opts.timeZone, now, {
			allowFuture: opts.allowFuture || correctingFuture
		});
		if (spentOnInput === '') {
			const d = businessDate(new Date(now), opts.timeZone);
			spentOn = `${d.year}-${pad(d.month)}-${pad(d.day)}`;
		}
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		errors.spentOn = e.fields.occurredAt ?? e.message;
	}

	const hasLines = (input.lines ?? []).length > 0;
	const typedAmount = isInt(input.amountCents) && input.amountCents > 0;
	const amountOk = typedAmount || (hasLines && input.amountCents === null);
	if (!amountOk) errors.amount = 'Amount must be greater than 0';

	const payeeName = clean(input.payee) ?? '';
	if (payeeName.length < 1 || payeeName.length > 60) errors.payee = 'Enter who was paid';

	const eventId = input.eventId || null;
	const orderId = input.orderId || null;
	if (
		eventId &&
		!(await db.select({ id: events.id }).from(events).where(eq(events.id, eventId)).get())
	)
		errors.eventId = 'Event not found';
	if (
		orderId &&
		!(await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).get())
	)
		errors.orderId = 'Order not found';
	if (eventId && orderId) errors.eventId = 'Choose an event or an order, not both';

	const adjustmentCents = input.adjustmentCents ?? 0;
	if (!isInt(adjustmentCents)) errors.adjustment = 'Enter an amount like 4.99';

	const lines = input.lines ?? [];
	const planned: (PlannedLine | null)[] = [];
	if (lines.length === 0) {
		const categoryError = await checkCategory(db, input.categoryId);
		if (categoryError) errors.category = categoryError;
		if (adjustmentCents !== 0 && !errors.adjustment)
			errors.adjustment = 'Add items to spread tax or discounts';
		if (amountOk && !categoryError)
			planned.push({
				kind: 'other',
				categoryId: input.categoryId!,
				description: null,
				lineCents: input.amountCents as number
			});
	} else {
		const newNames = new Set<string>();
		const seenCodes = new Set<string>();
		// The resale products the expense being corrected bought.
		const correcting = new Set(
			input.replaces?.id
				? (
						await db
							.select({ p: expenseLines.productId })
							.from(expenseLines)
							.where(eq(expenseLines.expenseId, input.replaces.id))
							.all()
					).flatMap((r) => (r.p ? [r.p] : []))
				: []
		);
		for (const [i, line] of lines.entries()) {
			const key = (field: string) => `lines.${i}.${field}`;
			if (line?.kind === 'stock')
				planned.push(await planStockLine(db, line, key, errors, newNames, seenCodes));
			else if (line?.kind === 'other') planned.push(await planOtherLine(db, line, key, errors));
			else if (line?.kind === 'resale')
				planned.push(await planResaleLine(db, line, key, errors, correcting));
			else {
				errors.lines = 'Each line must be an item or other';
				planned.push(null);
			}
		}
	}

	const receipt = input.receipt && input.receipt.length > 0 ? input.receipt : null;
	if (receipt) {
		try {
			sniffReceipt(receipt);
		} catch (e) {
			if (!(e instanceof ValidationError)) throw e;
			Object.assign(errors, e.fields);
		}
	}

	let original: { receiptFile: string | null; receiptMime: string | null } | null = null;
	const replaceReason = input.replaces?.reason?.trim() ?? '';
	if (input.replaces) {
		if (!replaceReason) errors.replaceReason = 'Give a reason for the correction';
		const row = await db
			.select({
				voidedAt: expenses.voidedAt,
				receiptFile: expenses.receiptFile,
				receiptMime: expenses.receiptMime
			})
			.from(expenses)
			.where(eq(expenses.id, input.replaces.id))
			.get();
		if (!row) errors.replaces = 'Expense not found';
		else if (row.voidedAt !== null) errors.replaces = 'This expense was already voided';
		else original = row;
	}

	const ready = planned.filter((l): l is PlannedLine => l !== null);
	let summary: ReturnType<typeof summarizeExpense> | null = null;
	if (amountOk && !errors.adjustment && ready.length === planned.length && ready.length > 0) {
		const lineCents = ready.map((l) => l.lineCents);
		const subtotal = lineCents.reduce((a, b) => a + b, 0);
		const adjustment = lines.length ? adjustmentCents : 0;
		if (subtotal + adjustment < 0) errors.adjustment = "Discounts can't be more than the lines";
		else if (subtotal === 0 && adjustment !== 0)
			errors.adjustment = 'Add line amounts to spread tax or discounts';
		else {
			summary = summarizeExpense(input.amountCents ?? 0, lineCents, adjustment);
		}
	}

	if (Object.keys(errors).length) throw new ValidationError(errors);
	if (!summary) throw new Error('Expense validation did not produce totals');
	const totals = summary;
	const amountPaidCents = input.amountCents ?? totals.businessCents;

	return await withTransaction(db, async (t) => {
		// Items whose later make sessions and packs need re-costing, and the earliest date involved.
		const costed = new Set<string>();
		let costedFrom = occurredAt;
		const resold: { productId: string; at: number }[] = [];
		// Items the expense being corrected already had lines for.
		const resaved = new Set<string>();
		// Void the original first, so its purchase rows are gone before the new ones go in.
		if (input.replaces) {
			const voided = await voidIn(t, input.replaces.id, replaceReason, now);
			if (!voided) throw new ValidationError({ replaces: 'This expense was already voided' });
			for (const itemId of voided.itemIds) costed.add(itemId);
			for (const itemId of voided.itemIds) resaved.add(itemId);
			for (const productId of voided.productIds) resold.push({ productId, at: voided.occurredAt });
			if (voided.itemIds.length) costedFrom = Math.min(costedFrom, voided.occurredAt);
		}
		const payee = await findOrCreatePayee(t, payeeName);

		const resolved = await mapSeq(ready, async (line, i) => {
			const s = line.stock;
			if (!s) return { line, itemId: null, packageId: null };
			let itemId = s.itemId;
			if (s.newItem) {
				const { name, kind, unit } = s.newItem;
				const dimension = UNITS[unit].dimension;
				itemId = await rekey(
					`lines.${i}.item`,
					async () =>
						(
							await createItem(t, {
								name,
								kind,
								dimension,
								displayUnit: dimension === 'count' ? 'each' : unit,
								category: null
							})
						).id
				);
			}
			let packageId = s.packageId;
			if (s.newPackage) {
				const pkg = s.newPackage;
				packageId = await rekey(
					`lines.${i}.package`,
					async () => (await addPackage(t, itemId!, pkg)).id
				);
			} else if (s.resize) {
				const size = s.resize;
				await rekey(`lines.${i}.package`, async () => await setPackageSize(t, packageId!, size));
			}
			for (const code of s.barcodes)
				await rekey(`lines.${i}.barcode`, async () => await attachBarcode(t, packageId!, code));
			return { line, itemId, packageId };
		});

		const id = newId('expense');
		const latest = (
			await t
				.select({ v: max(expenses.createdAt) })
				.from(expenses)
				.get()
		)?.v;
		// Strictly after the newest expense, so same-millisecond entries keep their order.
		const createdAt = Math.max(now, (latest ?? -Infinity) + 1);
		await t
			.insert(expenses)
			.values({
				id,
				spentOn,
				occurredAt,
				amountCents: amountPaidCents,
				adjustmentCents: totals.adjustmentCents,
				businessCents: totals.businessCents,
				payeeId: payee.id,
				paymentMethod: clean(input.paymentMethod),
				note: input.note?.trim() || null,
				eventId,
				orderId,
				createdAt,
				createdBy: input.userId
			})
			.run();

		for (const [i, { line, itemId, packageId }] of resolved.entries()) {
			const lineId = newId('expense-line');
			const allocatedCents = totals.lineTotals[i];
			const qtyBase = line.stock ? line.stock.count * line.stock.sizeBase : null;
			const countValue = line.stock?.count ?? line.resale?.count ?? null;
			const priceEach = line.stock?.priceEachCents ?? line.resale?.priceEachCents ?? null;
			await t
				.insert(expenseLines)
				.values({
					id: lineId,
					expenseId: id,
					position: i,
					kind: line.kind,
					categoryId: line.categoryId,
					description: line.description,
					itemId,
					productId: line.resale?.productId ?? null,
					packageId,
					count: countValue,
					qtyBase,
					priceEachCents: priceEach,
					lineCents: line.lineCents,
					allocatedCents
				})
				.run();
			if (line.resale) {
				resold.push({ productId: line.resale.productId, at: occurredAt });
				await recordPurchaseStock(t, {
					productId: line.resale.productId,
					expenseLineId: lineId,
					count: line.resale.count,
					unitCostCents: allocatedCents / line.resale.count,
					occurredAt,
					userId: input.userId
				});
			}
			if (line.stock && itemId && qtyBase !== null) {
				// Shown on the date field; a later date can't help a line already there before the switch.
				const switched = await switchedBefore(t, itemId, occurredAt);
				if (switched)
					throw new ValidationError({
						spentOn: resaved.has(itemId)
							? `${switched}, so lines for it dated before then can't change.`
							: `${switched}. Use a later date.`
					});
				await recordPurchase(
					t,
					{
						itemId,
						qtyBase,
						totalCents: allocatedCents,
						occurredAt,
						userId: input.userId,
						expenseLineId: lineId
					},
					{ cascade: false }
				);
				costed.add(itemId);
			}
		}
		// Once for the whole save, so a correction counts only what really changed.
		const cascade = await cascadeCosts(t, [...costed], costedFrom, resold);
		// A correction to fewer than were since sold leaves stock short.
		for (const productId of new Set(resold.map((r) => r.productId)))
			await flagIfShort(t, productId, now);

		// Last, so a failed write rolls back everything above.
		let stored: { file: string; mime: string } | null = null;
		if (receipt) stored = await writeReceipt(files, id, receipt);
		else if (original?.receiptFile && original.receiptMime) {
			// A correction keeps the original's photo unless a new one was chosen.
			const file = await copyReceipt(files, original.receiptFile, id);
			if (file) stored = { file, mime: original.receiptMime };
		}
		if (stored) {
			await t
				.update(expenses)
				.set({ receiptFile: stored.file, receiptMime: stored.mime })
				.where(eq(expenses.id, id))
				.run();
		}
		return { id, cascade };
	});
}

/**
 * Voids the expense and its purchase rows inside the caller's transaction, without re-costing;
 * returns the items and resale products it bought and its date, or null if it was already voided.
 */
async function voidIn(
	t: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<{ itemIds: string[]; productIds: string[]; occurredAt: number } | null> {
	const row = await t
		.select({ voidedAt: expenses.voidedAt, occurredAt: expenses.occurredAt })
		.from(expenses)
		.where(eq(expenses.id, id))
		.get();
	if (!row) throw new ValidationError({ expense: 'Expense not found' });
	if (row.voidedAt !== null) return null;
	await t
		.update(expenses)
		.set({ voidedAt: now, voidReason: reason.trim() })
		.where(eq(expenses.id, id))
		.run();
	const lines = await t
		.select({ id: expenseLines.id, itemId: expenseLines.itemId, productId: expenseLines.productId })
		.from(expenseLines)
		.where(eq(expenseLines.expenseId, id))
		.all();
	await voidPurchases(
		t,
		lines.map((l) => l.id),
		reason,
		now,
		{ cascade: false }
	);
	// Resale lines bought product stock: take it back out and recompute those products.
	await voidProductMovementsFor(
		t,
		'expenseLine',
		lines.map((l) => l.id),
		reason.trim(),
		now
	);
	const itemIds = [...new Set(lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
	const productIds = [...new Set(lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
	return { itemIds, productIds, occurredAt: row.occurredAt };
}

export async function voidExpense(
	db: CoreDb,
	id: string,
	reason: string,
	now: number
): Promise<{ cascade: CascadeResult }> {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for voiding' });
	return await withTransaction(db, async (t) => {
		const voided = await voidIn(t, id, reason, now);
		if (!voided) return { cascade: { sessions: 0, packs: 0, sales: 0, orders: 0 } };
		const cascade = await cascadeCosts(
			t,
			voided.itemIds,
			voided.occurredAt,
			voided.productIds.map((productId) => ({ productId, at: voided.occurredAt }))
		);
		// Taking bought stock back out can leave it short of what was since sold.
		for (const productId of voided.productIds) await flagIfShort(t, productId, now);
		return { cascade };
	});
}

export async function getExpense(db: CoreDb, id: string): Promise<ExpenseDetail | null> {
	const row = await db
		.select({ e: expenses, payee: { id: payees.id, name: payees.name } })
		.from(expenses)
		.innerJoin(payees, eq(payees.id, expenses.payeeId))
		.where(eq(expenses.id, id))
		.get();
	if (!row) return null;
	const { e } = row;
	const lines = await db
		.select({
			id: expenseLines.id,
			kind: expenseLines.kind,
			categoryId: expenseLines.categoryId,
			categoryName: expenseCategories.name,
			description: expenseLines.description,
			itemId: expenseLines.itemId,
			itemName: items.name,
			packageId: expenseLines.packageId,
			packageLabel: packages.label,
			productId: expenseLines.productId,
			productName: products.name,
			count: expenseLines.count,
			priceEachCents: expenseLines.priceEachCents,
			lineCents: expenseLines.lineCents,
			allocatedCents: expenseLines.allocatedCents
		})
		.from(expenseLines)
		.innerJoin(expenseCategories, eq(expenseCategories.id, expenseLines.categoryId))
		.leftJoin(items, eq(items.id, expenseLines.itemId))
		.leftJoin(packages, eq(packages.id, expenseLines.packageId))
		.leftJoin(products, eq(products.id, expenseLines.productId))
		.where(eq(expenseLines.expenseId, id))
		.orderBy(asc(expenseLines.position))
		.all();
	return {
		id: e.id,
		spentOn: e.spentOn,
		amountCents: e.amountCents,
		adjustmentCents: e.adjustmentCents,
		businessCents: e.businessCents,
		payee: row.payee,
		paymentMethod: e.paymentMethod,
		note: e.note,
		receiptFile: e.receiptFile,
		receiptMime: e.receiptMime,
		voided: e.voidedAt !== null,
		voidReason: e.voidReason,
		eventId: e.eventId,
		orderId: e.orderId,
		createdBy: e.createdBy,
		lines
	};
}

export async function listExpenses(
	db: CoreDb,
	opts: { from: string; to: string; q?: string; categoryId?: string; includeVoided?: boolean }
): Promise<ExpenseRow[]> {
	const inRange = and(gte(expenses.spentOn, opts.from), lte(expenses.spentOn, opts.to));
	const rows = await db
		.select({ e: expenses, payeeName: payees.name })
		.from(expenses)
		.innerJoin(payees, eq(payees.id, expenses.payeeId))
		.where(opts.includeVoided ? inRange : and(inRange, isNull(expenses.voidedAt)))
		.orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
		.all();
	if (rows.length === 0) return [];
	const lines = await db
		.select({
			expenseId: expenseLines.expenseId,
			categoryId: expenseLines.categoryId,
			categoryName: expenseCategories.name,
			description: expenseLines.description,
			allocatedCents: expenseLines.allocatedCents,
			itemName: items.name,
			productName: products.name
		})
		.from(expenseLines)
		.innerJoin(expenseCategories, eq(expenseCategories.id, expenseLines.categoryId))
		.leftJoin(items, eq(items.id, expenseLines.itemId))
		.leftJoin(products, eq(products.id, expenseLines.productId))
		.where(
			inArray(
				expenseLines.expenseId,
				rows.map((r) => r.e.id)
			)
		)
		.orderBy(asc(expenseLines.position))
		.all();
	const byExpense = new Map<string, typeof lines>();
	for (const l of lines) byExpense.set(l.expenseId, [...(byExpense.get(l.expenseId) ?? []), l]);
	const needle = opts.q?.trim().toLowerCase() ?? '';
	const out: ExpenseRow[] = [];
	for (const { e, payeeName } of rows) {
		const ls = byExpense.get(e.id) ?? [];
		if (needle) {
			const hay = [
				payeeName,
				e.note,
				...ls.flatMap((l) => [l.itemName, l.productName, l.description])
			];
			if (!hay.some((t) => t && t.toLowerCase().includes(needle))) continue;
		}
		let matchCents: number | null = null;
		if (opts.categoryId) {
			const hit = ls.filter((l) => l.categoryId === opts.categoryId);
			if (hit.length === 0) continue;
			matchCents = hit.reduce((n, l) => n + l.allocatedCents, 0);
		}
		const cats = [...new Set(ls.map((l) => l.categoryName))];
		out.push({
			id: e.id,
			spentOn: e.spentOn,
			payeeName,
			amountCents: e.amountCents,
			businessCents: e.businessCents,
			categoryText: cats.length === 1 ? cats[0] : `${cats.length} categories`,
			itemCount: ls.length,
			matchCents,
			hasReceipt: e.receiptFile !== null,
			voided: e.voidedAt !== null,
			createdBy: e.createdBy
		});
	}
	return out;
}

/** Business totals for non-voided expenses dated from..to (inclusive). */
export async function expenseTotals(
	db: CoreDb,
	opts: { from: string; to: string }
): Promise<{
	businessCents: number;
	byCategory: { categoryId: string; name: string; cents: number }[];
}> {
	const live = and(
		gte(expenses.spentOn, opts.from),
		lte(expenses.spentOn, opts.to),
		isNull(expenses.voidedAt)
	);
	const lines = await db
		.select({
			categoryId: expenseLines.categoryId,
			name: expenseCategories.name,
			sortOrder: expenseCategories.sortOrder,
			cents: expenseLines.allocatedCents
		})
		.from(expenseLines)
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.innerJoin(expenseCategories, eq(expenseCategories.id, expenseLines.categoryId))
		.where(live)
		.all();
	const byId = new Map<string, { categoryId: string; name: string; cents: number; sort: number }>();
	for (const l of lines) {
		const cur = byId.get(l.categoryId) ?? {
			categoryId: l.categoryId,
			name: l.name,
			cents: 0,
			sort: l.sortOrder
		};
		cur.cents += l.cents;
		byId.set(l.categoryId, cur);
	}
	const byCategory = [...byId.values()]
		.filter((c) => c.cents !== 0)
		.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'en'))
		.map(({ categoryId, name, cents }) => ({ categoryId, name, cents }));
	return {
		businessCents: lines.reduce((sum, l) => sum + l.cents, 0),
		byCategory
	};
}

/** Newest non-voided price each per package and payee, plus per package at any payee (payeeId null). */
export async function lastPrices(
	db: CoreDb
): Promise<{ packageId: string; payeeId: string | null; priceEachCents: number }[]> {
	const rows = await db
		.select({
			packageId: expenseLines.packageId,
			payeeId: expenses.payeeId,
			priceEachCents: expenseLines.priceEachCents
		})
		.from(expenseLines)
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.where(and(eq(expenseLines.kind, 'stock'), isNull(expenses.voidedAt)))
		.orderBy(desc(expenses.spentOn), desc(expenses.createdAt), desc(expenseLines.position))
		.all();
	const seen = new Set<string>();
	const out: { packageId: string; payeeId: string | null; priceEachCents: number }[] = [];
	for (const r of rows) {
		if (r.packageId === null || r.priceEachCents === null) continue;
		for (const payeeId of [r.payeeId, null]) {
			const k = `${r.packageId}|${payeeId ?? ''}`;
			if (seen.has(k)) continue;
			seen.add(k);
			out.push({ packageId: r.packageId, payeeId, priceEachCents: r.priceEachCents });
		}
	}
	return out;
}

/** The expense behind each purchase row, for linking from the item page. */
export async function purchaseSources(
	db: CoreDb,
	movementIds: string[]
): Promise<Map<string, { expenseId: string; payeeName: string }>> {
	const out = new Map<string, { expenseId: string; payeeName: string }>();
	if (movementIds.length === 0) return out;
	const rows = await db
		.select({ movementId: stockMovements.id, expenseId: expenses.id, payeeName: payees.name })
		.from(stockMovements)
		.innerJoin(expenseLines, eq(expenseLines.id, stockMovements.expenseLineId))
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.innerJoin(payees, eq(payees.id, expenses.payeeId))
		.where(inArray(stockMovements.id, movementIds))
		.all();
	for (const r of rows) out.set(r.movementId, { expenseId: r.expenseId, payeeName: r.payeeName });
	return out;
}
