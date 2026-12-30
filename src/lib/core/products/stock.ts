import { and, desc, eq, gt, inArray, isNull, lte, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { productMovements, products, settings } from '../db/schema';
import { ValidationError } from '../errors';
import { clock, newId } from '../action-scope';

/** `count` is a stock count: it moves stock to what was counted and never joins the average. */
export type ProductMovementType =
	'opening' | 'pack' | 'freeze' | 'thaw' | 'sale' | 'write_off' | 'purchase' | 'count' | 'order';

export type ProductEntry = {
	id: string;
	type: ProductMovementType;
	freshDelta: number;
	frozenDelta: number;
	unitCostCents: number | null;
	occurredAt: number;
	createdAt: number;
};

export type ProductMovement = ProductEntry & {
	productId: string;
	packId: string | null;
	/** Set on a row a write-off wrote: it is voided through the write-off. */
	writeOffId: string | null;
	/** Set on a row a sale line, an order line or a resale expense line wrote. */
	fromRecord: boolean;
	note: string | null;
	createdBy: string | null;
};

export type ProductState = { fresh: number; frozen: number; avgCostCents: number };

const compareEntries = (a: ProductEntry, b: ProductEntry): number =>
	a.occurredAt - b.occurredAt ||
	a.createdAt - b.createdAt ||
	(a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Pure: replays entries in date order. Average is the mean cost of the last `window` cost rows. */
export function replayProduct(entries: ProductEntry[], window: number): ProductState {
	const sorted = [...entries].sort(compareEntries);
	let fresh = 0;
	let frozen = 0;
	const costed: number[] = [];
	for (const e of sorted) {
		fresh += e.freshDelta;
		frozen += e.frozenDelta;
		if (
			(e.type === 'opening' || e.type === 'pack' || e.type === 'purchase') &&
			e.freshDelta + e.frozenDelta > 0 &&
			e.unitCostCents !== null
		)
			costed.push(e.unitCostCents);
	}
	const basis = window > 0 ? costed.slice(-window) : [];
	const avgCostCents = basis.length ? basis.reduce((a, b) => a + b, 0) / basis.length : 0;
	return { fresh, frozen, avgCostCents };
}

type Row = typeof productMovements.$inferSelect;

function toMovement(r: Row): ProductMovement {
	return {
		id: r.id,
		type: r.type,
		freshDelta: r.freshDelta,
		frozenDelta: r.frozenDelta,
		unitCostCents: r.unitCostCents,
		occurredAt: r.occurredAt,
		createdAt: r.createdAt,
		productId: r.productId,
		packId: r.packId,
		writeOffId: r.writeOffId,
		fromRecord: r.saleLineId !== null || r.orderLineId !== null || r.expenseLineId !== null,
		note: r.note,
		createdBy: r.createdBy
	};
}

const liveRows = async (db: CoreDb, productId: string) =>
	await db
		.select()
		.from(productMovements)
		.where(and(eq(productMovements.productId, productId), isNull(productMovements.voidedAt)))
		.all();

async function costWindow(db: CoreDb): Promise<number> {
	return (await db.select({ w: settings.costWindow }).from(settings).get())?.w ?? 3;
}

/** The average cost as of `at`: replays live rows dated on or before it. */
export async function productAvgAt(db: CoreDb, productId: string, at: number): Promise<number> {
	const rows = await db
		.select()
		.from(productMovements)
		.where(
			and(
				eq(productMovements.productId, productId),
				isNull(productMovements.voidedAt),
				lte(productMovements.occurredAt, at)
			)
		)
		.all();
	return replayProduct(rows.map(toMovement), await costWindow(db)).avgCostCents;
}

/**
 * A count is what was on the shelf at its time, so its difference changes when a row dated before
 * it is entered, corrected or voided later. Counts saved without their amount keep theirs.
 */
async function settleCounts(db: CoreDb, rows: Row[]): Promise<Row[]> {
	const out: Row[] = [];
	let fresh = 0;
	let frozen = 0;
	for (const row of [...rows].sort(compareEntries)) {
		let r = row;
		if (r.countedFresh !== null && r.countedFrozen !== null) {
			const freshDelta = r.countedFresh - fresh;
			const frozenDelta = r.countedFrozen - frozen;
			if (freshDelta !== r.freshDelta || frozenDelta !== r.frozenDelta) {
				r = { ...r, freshDelta, frozenDelta };
				await db
					.update(productMovements)
					.set({ freshDelta, frozenDelta })
					.where(eq(productMovements.id, r.id))
					.run();
			}
		}
		fresh += r.freshDelta;
		frozen += r.frozenDelta;
		out.push(r);
	}
	return out;
}

export async function recomputeProduct(db: CoreDb, productId: string): Promise<ProductState> {
	const state = replayProduct(
		(await settleCounts(db, await liveRows(db, productId))).map(toMovement),
		await costWindow(db)
	);
	await db
		.update(products)
		.set({ freshQty: state.fresh, frozenQty: state.frozen, avgCostCents: state.avgCostCents })
		.where(eq(products.id, productId))
		.run();
	return state;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown, min: number): v is number =>
	isNum(v) && Number.isInteger(v) && v >= min;
const QTY_ERROR = 'Quantity must be a whole number of 1 or more';

async function insertRow(
	db: CoreDb,
	row: {
		productId: string;
		type: ProductMovementType;
		freshDelta: number;
		frozenDelta: number;
		countedFresh?: number;
		countedFrozen?: number;
		unitCostCents: number | null;
		packId?: string | null;
		saleLineId?: string | null;
		orderLineId?: string | null;
		writeOffId?: string | null;
		expenseLineId?: string | null;
		occurredAt: number;
		userId: string | null;
		note?: string | null;
	}
): Promise<ProductState> {
	if (
		!(await db
			.select({ id: products.id })
			.from(products)
			.where(eq(products.id, row.productId))
			.get())
	)
		throw new ValidationError({ product: 'Product not found' });
	if (!isNum(row.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const latest = (
		await db
			.select({ v: max(productMovements.createdAt) })
			.from(productMovements)
			.where(eq(productMovements.productId, row.productId))
			.get()
	)?.v;
	// Strictly after the product's newest row, so same-millisecond writes keep insertion order.
	const createdAt = Math.max(clock(), (latest ?? -Infinity) + 1);
	const { userId, note, packId, saleLineId, orderLineId, writeOffId, expenseLineId, ...rest } = row;
	await db
		.insert(productMovements)
		.values({
			id: newId('product-movement'),
			...rest,
			packId: packId ?? null,
			saleLineId: saleLineId ?? null,
			orderLineId: orderLineId ?? null,
			writeOffId: writeOffId ?? null,
			expenseLineId: expenseLineId ?? null,
			createdBy: userId,
			note: note?.trim() || null,
			createdAt
		})
		.run();
	return await recomputeProduct(db, row.productId);
}

export async function addStockByHand(
	db: CoreDb,
	input: {
		productId: string;
		qty: number;
		unitCostCents: number;
		frozen: boolean;
		occurredAt: number;
		userId: string | null;
		note?: string;
	}
): Promise<void> {
	const errors: Record<string, string> = {};
	if (!isCount(input.qty, 1)) errors.qty = QTY_ERROR;
	if (!(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	await withTransaction(
		db,
		async (tx) =>
			await insertRow(tx, {
				productId: input.productId,
				type: 'opening',
				freshDelta: input.frozen ? 0 : input.qty,
				frozenDelta: input.frozen ? input.qty : 0,
				unitCostCents: input.unitCostCents,
				occurredAt: input.occurredAt,
				userId: input.userId,
				note: input.note
			})
	);
}

/**
 * Sets `needs_count_at` when fresh or frozen has gone below zero; an existing flag is kept.
 * Called after anything that can take stock short: a sale, a write-off, a freeze of more than
 * is fresh, a voided or corrected resale purchase.
 */
export async function flagIfShort(db: CoreDb, productId: string, at: number): Promise<void> {
	const p = await db
		.select({ fresh: products.freshQty, frozen: products.frozenQty, n: products.needsCountAt })
		.from(products)
		.where(eq(products.id, productId))
		.get();
	if (p && (p.fresh < 0 || p.frozen < 0) && p.n === null)
		await db.update(products).set({ needsCountAt: at }).where(eq(products.id, productId)).run();
}

/**
 * A stock count: fresh and frozen become what was counted at that time, by a row with no cost, so
 * the average is unchanged. Rows dated after it still count. Clears Needs a count, unless stock
 * dated after the count has run short. A count that matches is kept too: it holds against work
 * dated before it but entered later.
 */
export async function recordCount(
	db: CoreDb,
	input: {
		productId: string;
		fresh: number;
		frozen: number;
		occurredAt: number;
		userId: string | null;
	}
): Promise<void> {
	const errors: Record<string, string> = {};
	const COUNT_ERROR = 'Enter a whole number of 0 or more';
	if (!isCount(input.fresh, 0)) errors.fresh = COUNT_ERROR;
	if (!isCount(input.frozen, 0)) errors.frozen = COUNT_ERROR;
	if (Object.keys(errors).length) throw new ValidationError(errors);
	await withTransaction(db, async (t) => {
		const p = await t
			.select({ id: products.id })
			.from(products)
			.where(eq(products.id, input.productId))
			.get();
		if (!p) throw new ValidationError({ product: 'Product not found' });
		const now = await insertRow(t, {
			productId: input.productId,
			type: 'count',
			// Worked out from the amounts counted as the row goes in.
			freshDelta: 0,
			frozenDelta: 0,
			countedFresh: input.fresh,
			countedFrozen: input.frozen,
			unitCostCents: null,
			occurredAt: input.occurredAt,
			userId: input.userId
		});
		if (now.fresh < 0 || now.frozen < 0) return;
		await t
			.update(products)
			.set({ needsCountAt: null })
			.where(eq(products.id, input.productId))
			.run();
	});
}

type MoveInput = { productId: string; qty: number; occurredAt: number; userId: string | null };

async function move(db: CoreDb, input: MoveInput, sign: 1 | -1): Promise<void> {
	if (!isCount(input.qty, 1)) throw new ValidationError({ qty: QTY_ERROR });
	await withTransaction(
		db,
		async (tx) =>
			await insertRow(tx, {
				productId: input.productId,
				type: sign === 1 ? 'freeze' : 'thaw',
				freshDelta: -sign * input.qty,
				frozenDelta: sign * input.qty,
				unitCostCents: null,
				occurredAt: input.occurredAt,
				userId: input.userId
			})
	);
}

/** Never blocks for low stock: fresh may go below zero. */
export const freeze = async (db: CoreDb, input: MoveInput): Promise<void> =>
	await move(db, input, 1);
export const thaw = async (db: CoreDb, input: MoveInput): Promise<void> =>
	await move(db, input, -1);

/** The row a saved pack writes. Runs inside the caller's transaction. */
export async function recordPackStock(
	db: CoreDb,
	input: {
		productId: string;
		packId: string;
		fresh: number;
		frozen: number;
		unitCostCents: number | null;
		occurredAt: number;
		userId: string | null;
	}
): Promise<void> {
	if (!isCount(input.fresh, 0) || !isCount(input.frozen, 0))
		throw new ValidationError({ made: 'Counts must be whole numbers' });
	if (input.unitCostCents !== null && !(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		throw new ValidationError({ unitCost: 'Cost must be 0 or more' });
	await insertRow(db, {
		productId: input.productId,
		type: 'pack',
		freshDelta: input.fresh,
		frozenDelta: input.frozen,
		unitCostCents: input.unitCostCents,
		packId: input.packId,
		occurredAt: input.occurredAt,
		userId: input.userId
	});
}

/**
 * How many to take for `qty` sold or written off: fresh first, then frozen.
 * Any shortfall comes off fresh, so fresh can go below zero.
 */
export async function takeStock(
	db: CoreDb,
	productId: string,
	qty: number
): Promise<{ freshDelta: number; frozenDelta: number }> {
	const p = await db
		.select({ fresh: products.freshQty, frozen: products.frozenQty })
		.from(products)
		.where(eq(products.id, productId))
		.get();
	if (!p) throw new ValidationError({ product: 'Product not found' });
	const fromFresh = Math.min(qty, Math.max(0, p.fresh));
	const fromFrozen = Math.min(qty - fromFresh, Math.max(0, p.frozen));
	return { freshDelta: -(qty - fromFrozen), frozenDelta: -fromFrozen };
}

/**
 * `takeStock` for a record dated `at` that may arrive late. A live count dated after `at` has
 * already seen it, so it takes nothing and says so.
 */
export async function takeStockAt(
	db: CoreDb,
	productId: string,
	qty: number,
	at: number
): Promise<{ freshDelta: number; frozenDelta: number; note: string | null }> {
	const counted = await db
		.select({ id: productMovements.id })
		.from(productMovements)
		.where(
			and(
				eq(productMovements.productId, productId),
				eq(productMovements.type, 'count'),
				isNull(productMovements.voidedAt),
				gt(productMovements.occurredAt, at)
			)
		)
		.get();
	if (counted) return { freshDelta: 0, frozenDelta: 0, note: 'Counted after this' };
	return { ...(await takeStock(db, productId, qty)), note: null };
}

type TakeInput = {
	productId: string;
	freshDelta: number;
	frozenDelta: number;
	unitCostCents: number | null;
	occurredAt: number;
	userId: string | null;
	note?: string | null;
};

/** The row a sale line writes. Runs inside the caller's transaction. */
export async function recordSaleStock(
	db: CoreDb,
	input: TakeInput & { saleLineId: string }
): Promise<void> {
	await insertRow(db, { ...input, type: 'sale' });
}

/** The row a picked-up order line writes. Runs inside the caller's transaction. */
export async function recordOrderStock(
	db: CoreDb,
	input: TakeInput & { orderLineId: string }
): Promise<void> {
	await insertRow(db, { ...input, type: 'order' });
}

/** The row a product write-off writes. Runs inside the caller's transaction. */
export async function recordWriteOffStock(
	db: CoreDb,
	input: TakeInput & { writeOffId: string }
): Promise<void> {
	await insertRow(db, { ...input, type: 'write_off' });
}

/** The fresh stock a resale expense line buys, at its allocated cost each. Runs inside the caller's transaction. */
export async function recordPurchaseStock(
	db: CoreDb,
	input: {
		productId: string;
		expenseLineId: string;
		count: number;
		unitCostCents: number;
		occurredAt: number;
		userId: string | null;
	}
): Promise<void> {
	await insertRow(db, {
		productId: input.productId,
		type: 'purchase',
		freshDelta: input.count,
		frozenDelta: 0,
		unitCostCents: input.unitCostCents,
		expenseLineId: input.expenseLineId,
		occurredAt: input.occurredAt,
		userId: input.userId
	});
}

const LINK = {
	pack: productMovements.packId,
	saleLine: productMovements.saleLineId,
	orderLine: productMovements.orderLineId,
	writeOff: productMovements.writeOffId,
	expenseLine: productMovements.expenseLineId
} as const;

/** Voids the live rows a parent record wrote (a pack, sale or order lines, write-offs), then recomputes. */
export async function voidProductMovementsFor(
	db: CoreDb,
	link: keyof typeof LINK,
	ids: string[],
	reason: string,
	now: number
): Promise<void> {
	if (ids.length === 0) return;
	await withTransaction(db, async (t) => {
		const live = and(inArray(LINK[link], ids), isNull(productMovements.voidedAt));
		const rows = await t
			.select({ p: productMovements.productId })
			.from(productMovements)
			.where(live)
			.all();
		if (rows.length === 0) return;
		await t.update(productMovements).set({ voidedAt: now, voidReason: reason }).where(live).run();
		for (const p of new Set(rows.map((r) => r.p))) await recomputeProduct(t, p);
	});
}

export async function voidProductMovementsForPack(
	db: CoreDb,
	packId: string,
	reason: string,
	now: number
): Promise<void> {
	await voidProductMovementsFor(db, 'pack', [packId], reason, now);
}

/** Voids a hand-recorded row (opening, freeze, thaw or count) with a reason; pack rows go with their pack. */
export async function voidProductMovement(
	db: CoreDb,
	id: string,
	reason: string,
	now: number,
	opts: { productId?: string } = {}
): Promise<void> {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Enter a reason' });
	await withTransaction(db, async (t) => {
		const row = await t.select().from(productMovements).where(eq(productMovements.id, id)).get();
		if (!row || (opts.productId !== undefined && row.productId !== opts.productId))
			throw new ValidationError({ movement: 'Entry not found' });
		if (row.type === 'pack' || row.packId !== null)
			throw new ValidationError({
				movement: 'This came from a pack - void the pack instead'
			});
		if (row.saleLineId !== null || row.type === 'sale')
			throw new ValidationError({ movement: 'This came from a sale - void the sale instead' });
		if (row.orderLineId !== null || row.type === 'order')
			throw new ValidationError({
				movement: 'This came from an order - move the order back from Picked up instead'
			});
		if (row.writeOffId !== null || row.expenseLineId !== null)
			throw new ValidationError({ movement: 'This entry is voided through its record' });
		if (row.voidedAt !== null) return;
		await t
			.update(productMovements)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(eq(productMovements.id, id))
			.run();
		await recomputeProduct(t, row.productId);
	});
}

/** Live rows, newest first. */
export async function listProductMovements(
	db: CoreDb,
	productId: string,
	limit = 50
): Promise<ProductMovement[]> {
	return (
		await db
			.select()
			.from(productMovements)
			.where(and(eq(productMovements.productId, productId), isNull(productMovements.voidedAt)))
			.orderBy(
				desc(productMovements.occurredAt),
				desc(productMovements.createdAt),
				desc(productMovements.id)
			)
			.limit(limit)
			.all()
	).map(toMovement);
}

export type ProductStock = { fresh: number; frozen: number; avgCostCents: number };

/** Current stock of every product, by id (the columns recomputeProduct keeps up to date). */
export async function stockByProduct(db: CoreDb): Promise<Map<string, ProductStock>> {
	const rows = await db
		.select({
			id: products.id,
			fresh: products.freshQty,
			frozen: products.frozenQty,
			avg: products.avgCostCents
		})
		.from(products)
		.all();
	return new Map(
		rows.map((r) => [r.id, { fresh: r.fresh, frozen: r.frozen, avgCostCents: r.avg }])
	);
}
