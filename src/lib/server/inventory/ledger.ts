import { and, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import type { AppDb } from '../db';
import { batchLines, items, prepKitLines, settings, stockMovements } from '../db/schema';
import { ValidationError } from '../errors';
import { cascadeCosts, type CascadeResult } from '../kitchen/cascade';

export type MovementType =
	'opening' | 'adjustment' | 'cost_override' | 'purchase' | 'prep' | 'kit_return' | 'batch';

/** Only these rows feed the average cost; kit returns and prep/batch deductions never do. */
export const COST_BASIS_TYPES: MovementType[] = ['opening', 'purchase', 'cost_override'];

export type LedgerEntry = {
	id: string;
	type: MovementType;
	/** Change in on hand; for a count, the difference at the time it was entered (display only). */
	qtyBase: number;
	unitCostCents: number | null;
	/** Set on count rows: on hand is this amount at this point in the ledger. */
	countedBase: number | null;
	/** Set on purchase rows: the expense line that bought this stock. */
	expenseLineId: string | null;
	/** Set on prep and kit_return rows: the kit line they came from. */
	prepKitLineId: string | null;
	/** Set on batch rows: the batch line they came from. */
	batchLineId: string | null;
	occurredAt: number;
	createdAt: number;
};

export type StockState = {
	onHandBase: number;
	avgCostCentsPerBase: number;
	/** Purchases used for the average, newest first. */
	costBasis: LedgerEntry[];
};

export type Movement = LedgerEntry & {
	itemId: string;
	note: string | null;
	createdBy: string | null;
	voided: boolean;
	voidReason: string | null;
};

/** A movement that fed the average cost, with the kits and batches it re-costed. */
export type CostedMovement = Movement & { cascade: CascadeResult };

const EPSILON = 1e-9;
const NO_CHANGE: CascadeResult = Object.freeze({ kits: 0, batches: 0 });

function compareEntries(a: LedgerEntry, b: LedgerEntry): number {
	return (
		a.occurredAt - b.occurredAt ||
		a.createdAt - b.createdAt ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

/** Pure: replays entries in date order and derives on-hand and average cost. */
export function replayLedger(entries: LedgerEntry[], window: number): StockState {
	const sorted = [...entries].sort(compareEntries);
	let onHandBase = 0;
	const purchases: LedgerEntry[] = [];
	for (const e of sorted) {
		// Counts are absolute: a count row sets on hand, so earlier edits don't shift it.
		if (e.countedBase !== null) {
			onHandBase = e.countedBase;
			continue;
		}
		onHandBase += e.qtyBase;
		if (!COST_BASIS_TYPES.includes(e.type)) continue;
		if (e.type === 'cost_override' || (e.qtyBase > 0 && e.unitCostCents !== null)) {
			purchases.push(e);
		}
	}
	const basis = window > 0 ? purchases.slice(-window) : [];
	const avgCostCentsPerBase = basis.length
		? basis.reduce((sum, e) => sum + (e.unitCostCents ?? 0), 0) / basis.length
		: 0;
	return { onHandBase, avgCostCentsPerBase, costBasis: basis.reverse() };
}

export function effectiveWindow(db: AppDb, itemId: string): number {
	const item = db
		.select({ costWindow: items.costWindow })
		.from(items)
		.where(eq(items.id, itemId))
		.get();
	if (item?.costWindow != null) return item.costWindow;
	const s = db.select({ costWindow: settings.costWindow }).from(settings).get();
	return s?.costWindow ?? 3;
}

type Row = typeof stockMovements.$inferSelect;

function toEntry(r: Row): LedgerEntry {
	return {
		id: r.id,
		type: r.type,
		qtyBase: r.qtyBase,
		unitCostCents: r.unitCostCents,
		countedBase: r.countedBase,
		expenseLineId: r.expenseLineId,
		prepKitLineId: r.prepKitLineId,
		batchLineId: r.batchLineId,
		occurredAt: r.occurredAt,
		createdAt: r.createdAt
	};
}

function toMovement(r: Row): Movement {
	return {
		...toEntry(r),
		itemId: r.itemId,
		note: r.note,
		createdBy: r.createdBy,
		voided: r.voidedAt !== null,
		voidReason: r.voidReason
	};
}

/** Replays the item's live ledger without writing anything. */
export function costState(db: AppDb, itemId: string): StockState {
	const rows = db
		.select()
		.from(stockMovements)
		.where(and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt)))
		.all();
	return replayLedger(rows.map(toEntry), effectiveWindow(db, itemId));
}

/** The item's average cost as it stood at a date, from its live rows up to then. */
export function avgCostAt(db: AppDb, itemId: string, at: number): number {
	const rows = db
		.select()
		.from(stockMovements)
		.where(and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt)))
		.all()
		.filter((r) => r.occurredAt <= at);
	return replayLedger(rows.map(toEntry), effectiveWindow(db, itemId)).avgCostCentsPerBase;
}

export function recomputeItem(db: AppDb, itemId: string): StockState {
	const rows = db
		.select()
		.from(stockMovements)
		.where(and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt)))
		.all();
	const state = replayLedger(rows.map(toEntry), effectiveWindow(db, itemId));
	db.update(items)
		.set({ onHandBase: state.onHandBase, avgCostCentsPerBase: state.avgCostCentsPerBase })
		.where(eq(items.id, itemId))
		.run();
	return state;
}

export function recomputeAll(db: AppDb): void {
	db.transaction((tx) => {
		for (const { id } of tx.select({ id: items.id }).from(items).all()) {
			recomputeItem(tx as unknown as AppDb, id);
		}
	});
}

function requireItem(db: AppDb, itemId: string): void {
	const found = db.select({ id: items.id }).from(items).where(eq(items.id, itemId)).get();
	if (!found) throw new ValidationError({ item: 'Item not found' });
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function insertMovement(
	db: AppDb,
	row: {
		itemId: string;
		type: MovementType;
		qtyBase: number;
		unitCostCents: number | null;
		countedBase?: number | null;
		occurredAt: number;
		createdBy: string | null;
		note?: string | null;
		expenseLineId?: string | null;
		prepKitLineId?: string | null;
		batchLineId?: string | null;
	}
): Movement {
	const id = crypto.randomUUID();
	// Strictly after the item's newest row, so same-millisecond writes keep insertion order.
	const latest = db
		.select({ v: max(stockMovements.createdAt) })
		.from(stockMovements)
		.where(eq(stockMovements.itemId, row.itemId))
		.get()?.v;
	const createdAt = Math.max(Date.now(), (latest ?? -Infinity) + 1);
	db.insert(stockMovements)
		.values({ id, ...row, note: row.note?.trim() || null, createdAt })
		.run();
	recomputeItem(db, row.itemId);
	return toMovement(db.select().from(stockMovements).where(eq(stockMovements.id, id)).get()!);
}

/** Inserts a purchase-like row and re-costs the kits and batches dated on or after it. */
function withCascade(db: AppDb, row: Parameters<typeof insertMovement>[1]): CostedMovement {
	const m = insertMovement(db, row);
	return { ...m, cascade: cascadeCosts(db, [m.itemId], m.occurredAt) };
}

/** Stock rows written by prep kits and batches. Never part of the cost basis. */
export function recordDerivedMovement(
	db: AppDb,
	row: {
		itemId: string;
		type: 'prep' | 'kit_return' | 'batch';
		qtyBase: number;
		unitCostCents: number | null;
		occurredAt: number;
		createdBy: string | null;
		note?: string | null;
		prepKitLineId?: string | null;
		batchLineId?: string | null;
	}
): Movement {
	if (!['prep', 'kit_return', 'batch'].includes(row.type))
		throw new Error(`recordDerivedMovement cannot write ${row.type} rows`);
	if (!isNum(row.qtyBase) || !isNum(row.occurredAt))
		throw new ValidationError({ qty: 'Enter a valid number' });
	if (row.type === 'prep' && !(row.qtyBase < 0))
		throw new Error('A prep movement must take stock out');
	if (row.type === 'kit_return' && !(row.qtyBase > 0))
		throw new Error('A kit return must put stock back');
	if (row.type === 'batch' && !(row.qtyBase < 0))
		throw new Error('A batch movement must take stock out');
	requireItem(db, row.itemId);
	return insertMovement(db, row);
}

export function recordOpening(
	db: AppDb,
	input: {
		itemId: string;
		qtyBase: number;
		unitCostCents: number;
		occurredAt: number;
		userId: string | null;
		note?: string;
	}
): CostedMovement {
	const errors: Record<string, string> = {};
	if (!(isNum(input.qtyBase) && input.qtyBase > 0)) errors.qty = 'Quantity must be greater than 0';
	if (!(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		requireItem(t, input.itemId);
		return withCascade(t, {
			itemId: input.itemId,
			type: 'opening',
			qtyBase: input.qtyBase,
			unitCostCents: input.unitCostCents,
			occurredAt: input.occurredAt,
			createdBy: input.userId,
			note: input.note
		});
	});
}

/**
 * Stock bought on an expense line. Runs inside the caller's transaction. Re-costs later kits and
 * batches unless `cascade: false`, for a caller that writes several rows and cascades once.
 */
export function recordPurchase(
	db: AppDb,
	input: {
		itemId: string;
		qtyBase: number;
		totalCents: number;
		occurredAt: number;
		userId: string | null;
		expenseLineId: string;
	},
	opts: { cascade?: boolean } = {}
): CostedMovement {
	const errors: Record<string, string> = {};
	if (!(isNum(input.qtyBase) && input.qtyBase > 0)) errors.qty = 'Quantity must be greater than 0';
	if (!(isNum(input.totalCents) && input.totalCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	const row = {
		itemId: input.itemId,
		type: 'purchase' as const,
		qtyBase: input.qtyBase,
		unitCostCents: input.totalCents / input.qtyBase,
		occurredAt: input.occurredAt,
		createdBy: input.userId,
		expenseLineId: input.expenseLineId
	};
	// One unit: the row and its cascade land together (a savepoint inside the caller's transaction).
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		requireItem(t, input.itemId);
		if (opts.cascade === false) return { ...insertMovement(t, row), cascade: NO_CHANGE };
		return withCascade(t, row);
	});
}

export function overrideAverageCost(
	db: AppDb,
	input: {
		itemId: string;
		unitCostCents: number;
		occurredAt: number;
		userId: string | null;
		note?: string;
	}
): CostedMovement {
	const errors: Record<string, string> = {};
	if (!(isNum(input.unitCostCents) && input.unitCostCents >= 0))
		errors.unitCost = 'Cost must be 0 or more';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		requireItem(t, input.itemId);
		return withCascade(t, {
			itemId: input.itemId,
			type: 'cost_override',
			qtyBase: 0,
			unitCostCents: input.unitCostCents,
			occurredAt: input.occurredAt,
			createdBy: input.userId,
			note: input.note
		});
	});
}

export function recordCount(
	db: AppDb,
	input: {
		occurredAt: number;
		userId: string | null;
		counts: { itemId: string; actualBase: number; reason: string }[];
	}
): { adjusted: number } {
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		let adjusted = 0;
		for (const c of input.counts) {
			if (!isNum(c.actualBase)) throw new ValidationError({ actual: 'Enter a valid number' });
			requireItem(t, c.itemId);
			const asOf = t
				.select()
				.from(stockMovements)
				.where(and(eq(stockMovements.itemId, c.itemId), isNull(stockMovements.voidedAt)))
				.all()
				.filter((r) => r.occurredAt <= input.occurredAt)
				.map(toEntry);
			const expected = replayLedger(asOf, 0).onHandBase;
			const diff = c.actualBase - expected;
			if (Math.abs(diff) <= EPSILON) continue;
			if (!c.reason?.trim()) throw new ValidationError({ reason: 'Give a reason for the change' });
			insertMovement(t, {
				itemId: c.itemId,
				type: 'adjustment',
				qtyBase: diff,
				unitCostCents: null,
				countedBase: c.actualBase,
				occurredAt: input.occurredAt,
				createdBy: input.userId,
				note: c.reason
			});
			adjusted++;
		}
		return { adjusted };
	});
}

/** Voids one row; a purchase-like row re-costs the kits and batches dated on or after it. */
export function voidMovement(db: AppDb, id: string, reason: string, now: number): CascadeResult {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for voiding' });
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const row = t.select().from(stockMovements).where(eq(stockMovements.id, id)).get();
		if (!row) throw new ValidationError({ movement: 'Entry not found' });
		if (row.expenseLineId !== null)
			throw new ValidationError({
				movement: 'This came from an expense - void the expense instead'
			});
		if (row.prepKitLineId !== null)
			throw new ValidationError({
				movement: 'This came from a prep kit - void the kit instead'
			});
		if (row.batchLineId !== null)
			throw new ValidationError({
				movement: 'This came from a batch - void the batch instead'
			});
		if (row.voidedAt !== null) return NO_CHANGE;
		t.update(stockMovements)
			.set({ voidedAt: now, voidReason: reason.trim() })
			.where(eq(stockMovements.id, id))
			.run();
		recomputeItem(t, row.itemId);
		return COST_BASIS_TYPES.includes(row.type)
			? cascadeCosts(t, [row.itemId], row.occurredAt)
			: NO_CHANGE;
	});
}

/**
 * Voids the purchase rows of these expense lines, recomputing each affected item once, then
 * re-costs later kits and batches unless `cascade: false` (the caller cascades once).
 */
export function voidPurchases(
	db: AppDb,
	expenseLineIds: string[],
	reason: string,
	now: number,
	opts: { cascade?: boolean } = {}
): CascadeResult {
	if (!reason?.trim()) throw new ValidationError({ reason: 'Give a reason for voiding' });
	if (expenseLineIds.length === 0) return NO_CHANGE;
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const live = and(
			inArray(stockMovements.expenseLineId, expenseLineIds),
			isNull(stockMovements.voidedAt)
		);
		const rows = t
			.select({ itemId: stockMovements.itemId, at: stockMovements.occurredAt })
			.from(stockMovements)
			.where(live)
			.all();
		if (rows.length === 0) return NO_CHANGE;
		t.update(stockMovements).set({ voidedAt: now, voidReason: reason.trim() }).where(live).run();
		const itemIds = [...new Set(rows.map((r) => r.itemId))];
		for (const itemId of itemIds) recomputeItem(t, itemId);
		if (opts.cascade === false) return NO_CHANGE;
		return cascadeCosts(t, itemIds, Math.min(...rows.map((r) => r.at)));
	});
}

export function listMovements(
	db: AppDb,
	itemId: string,
	opts: { includeVoided?: boolean } = {}
): Movement[] {
	const where = opts.includeVoided
		? eq(stockMovements.itemId, itemId)
		: and(eq(stockMovements.itemId, itemId), isNull(stockMovements.voidedAt));
	return db
		.select()
		.from(stockMovements)
		.where(where)
		.orderBy(
			desc(stockMovements.occurredAt),
			desc(stockMovements.createdAt),
			desc(stockMovements.id)
		)
		.all()
		.map(toMovement);
}

/** The prep kit or batch each derived row came from, by movement id (rows from neither are left out). */
export function derivedSources(
	db: AppDb,
	movements: Pick<LedgerEntry, 'id' | 'prepKitLineId' | 'batchLineId'>[]
): Map<string, { kitId: string | null; batchId: string | null }> {
	const out = new Map<string, { kitId: string | null; batchId: string | null }>();
	const kitLineIds = movements.flatMap((m) => (m.prepKitLineId ? [m.prepKitLineId] : []));
	const batchLineIds = movements.flatMap((m) => (m.batchLineId ? [m.batchLineId] : []));
	const kitOf = new Map(
		kitLineIds.length
			? db
					.select({ id: prepKitLines.id, kitId: prepKitLines.kitId })
					.from(prepKitLines)
					.where(inArray(prepKitLines.id, kitLineIds))
					.all()
					.map((r) => [r.id, r.kitId])
			: []
	);
	const batchOf = new Map(
		batchLineIds.length
			? db
					.select({ id: batchLines.id, batchId: batchLines.batchId })
					.from(batchLines)
					.where(inArray(batchLines.id, batchLineIds))
					.all()
					.map((r) => [r.id, r.batchId])
			: []
	);
	for (const m of movements) {
		const kitId = (m.prepKitLineId && kitOf.get(m.prepKitLineId)) || null;
		const batchId = (m.batchLineId && batchOf.get(m.batchLineId)) || null;
		if (kitId || batchId) out.set(m.id, { kitId, batchId });
	}
	return out;
}
