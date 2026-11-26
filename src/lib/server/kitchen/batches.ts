import { and, asc, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import type { AppDb } from '../db';
import { batchLines, batches, prepKits, products, stockMovements } from '../db/schema';
import { ValidationError } from '../errors';
import { avgCostAt, recomputeItem, recordDerivedMovement } from '../inventory/ledger';
import { recordBatchStock, voidProductMovementsForBatch } from '../products/stock';
import { getRecipe } from '../recipes/recipes';
import { getKit, lineWarning, notBeforeKit } from './prep';
import { batchesText } from './present';
import { UNITS, formatQty, type UnitId } from '../../units';

export type BatchLineKind = 'ingredient' | 'packaging' | 'extra' | 'kit';

export type BatchLine = {
	id: string;
	kind: BatchLineKind;
	/** Item name, extra description, or "Prep kit (2 batches)". */
	name: string;
	itemId: string | null;
	prepKitId: string | null;
	qty: number | null;
	unit: UnitId | null;
	/** "12 oz" for item lines, "" otherwise. */
	amountText: string;
	/** Null for an item line whose unit couldn't be converted; it was not deducted. */
	qtyBase: number | null;
	unitCostCents: number | null;
	costCents: number;
	warning: string | null;
};

export type BatchSummary = {
	id: string;
	recipeId: string;
	recipeName: string;
	productId: string | null;
	batches: number;
	expectedYield: number;
	madeCount: number;
	frozenCount: number;
	freshCount: number;
	costCents: number;
	perItemCents: number | null;
	costIncomplete: boolean;
	occurredAt: number;
	createdAt: number;
	createdBy: string | null;
	voided: boolean;
	voidedAt: number | null;
	voidReason: string | null;
	/** Made from one or more prep kits. */
	usedKits: boolean;
};

export type BatchDetail = BatchSummary & {
	product: { id: string; name: string } | null;
	lines: BatchLine[];
	kitIds: string[];
	warnings: string[];
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown, min: number): v is number =>
	isNum(v) && Number.isInteger(v) && v >= min;

type LineInsert = typeof batchLines.$inferInsert;
type BatchRow = typeof batches.$inferSelect;
type BatchLineRow = typeof batchLines.$inferSelect;

export function recordBatch(
	db: AppDb,
	input: {
		recipeId: string;
		batches: number;
		kitIds: string[];
		madeCount: number;
		frozenCount: number;
		occurredAt: number;
		userId: string | null;
	}
): string {
	const errors: Record<string, string> = {};
	const made = input.madeCount;
	if (!isCount(made, 0)) errors.madeCount = 'Made must be a whole number of 0 or more';
	if (!isCount(input.frozenCount, 0))
		errors.frozenCount = 'Frozen must be a whole number of 0 or more';
	else if (isCount(made, 0) && input.frozenCount > made)
		errors.frozenCount = "Frozen can't be more than made";
	const kitIds = [...new Set(input.kitIds ?? [])];
	if (kitIds.length === 0 && !(isCount(input.batches, 1) && input.batches <= 100))
		errors.batches = 'Batches must be a whole number from 1 to 100';
	if (!isNum(input.occurredAt)) errors.occurredAt = 'Enter a valid date';
	if (Object.keys(errors).length) throw new ValidationError(errors);

	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const recipe = getRecipe(t, input.recipeId);
		if (!recipe) throw new ValidationError({ recipe: 'Recipe not found' });

		let at = input.occurredAt;
		const kits = kitIds.map((id) => {
			const kit = t.select().from(prepKits).where(eq(prepKits.id, id)).get();
			if (!kit) throw new ValidationError({ kit: 'Kit not found' });
			if (kit.status !== 'waiting' || kit.voidedAt !== null || kit.recipeId !== recipe.id)
				throw new ValidationError({ kit: 'This kit is no longer waiting' });
			const after = notBeforeKit(
				t,
				kit.occurredAt,
				input.occurredAt,
				"A prep kit can't be newer than the batch"
			);
			at = Math.max(at, after);
			return kit;
		});
		const mult = kits.length ? kits.reduce((sum, k) => sum + k.batches, 0) : input.batches;

		const batchId = crypto.randomUUID();
		const planned: LineInsert[] = [];
		let incomplete = kits.some((k) => k.costIncomplete);
		for (const kit of kits)
			planned.push({
				id: crypto.randomUUID(),
				batchId,
				position: 0,
				kind: 'kit',
				prepKitId: kit.id,
				description: 'Prep kit',
				qty: kit.batches,
				costCents: kit.costCents
			});

		const unitCosts = new Map<string, number>();
		const costOf = (itemId: string) => {
			if (!unitCosts.has(itemId)) unitCosts.set(itemId, avgCostAt(t, itemId, at));
			return unitCosts.get(itemId)!;
		};
		for (const line of recipe.lines) {
			if (line.kind === 'extra') {
				const n = line.per === 'item' ? made : mult;
				planned.push({
					id: crypto.randomUUID(),
					batchId,
					position: 0,
					kind: 'extra',
					description: line.description,
					qty: n,
					unitCostCents: line.costCents,
					costCents: line.costCents * n
				});
				continue;
			}
			// A kit already took its container lines out of stock.
			if (line.kind === 'ingredient' && line.containerId !== null && kits.length) continue;
			const n = line.kind === 'packaging' && line.per === 'item' ? made : mult;
			// Nothing to take (per-item packaging when none were made).
			if (n === 0) continue;
			const unitCostCents = costOf(line.itemId);
			const qtyBase = line.qtyBase === null ? null : line.qtyBase * n;
			if (qtyBase === null || !(unitCostCents > 0)) incomplete = true;
			planned.push({
				id: crypto.randomUUID(),
				batchId,
				position: 0,
				kind: line.kind,
				itemId: line.itemId,
				itemName: line.itemName,
				qty: line.qty * n,
				unit: line.unit,
				qtyBase,
				unitCostCents,
				costCents: qtyBase === null ? 0 : qtyBase * unitCostCents
			});
		}
		planned.forEach((l, i) => (l.position = i));

		const costCents = planned.reduce((sum, l) => sum + (l.costCents ?? 0), 0);
		const perItemCents = made > 0 ? costCents / made : null;
		const productId = recipe.product?.id ?? null;
		// Strictly after the newest batch, so same-millisecond saves keep their order.
		const latest = t
			.select({ v: max(batches.createdAt) })
			.from(batches)
			.get()?.v;
		const createdAt = Math.max(Date.now(), (latest ?? -Infinity) + 1);
		t.insert(batches)
			.values({
				id: batchId,
				recipeId: recipe.id,
				recipeName: recipe.name,
				productId,
				batches: mult,
				expectedYield: recipe.yieldCount * mult,
				madeCount: made,
				frozenCount: input.frozenCount,
				costCents,
				perItemCents,
				costIncomplete: incomplete,
				occurredAt: at,
				createdAt,
				createdBy: input.userId
			})
			.run();

		for (const line of planned) {
			t.insert(batchLines).values(line).run();
			if (line.itemId == null || line.qtyBase == null || !(line.qtyBase > 0)) continue;
			recordDerivedMovement(t, {
				itemId: line.itemId,
				type: 'batch',
				qtyBase: -line.qtyBase,
				unitCostCents: line.unitCostCents ?? null,
				occurredAt: at,
				createdBy: input.userId,
				batchLineId: line.id
			});
		}

		if (kits.length)
			t.update(prepKits)
				.set({ status: 'used', usedByBatchId: batchId, closedAt: at })
				.where(inArray(prepKits.id, kitIds))
				.run();

		if (productId && made > 0)
			recordBatchStock(t, {
				productId,
				batchId,
				fresh: made - input.frozenCount,
				frozen: input.frozenCount,
				unitCostCents: perItemCents,
				occurredAt: at,
				userId: input.userId
			});
		return batchId;
	});
}

const linesOf = (db: AppDb, batchId: string): BatchLineRow[] =>
	db
		.select()
		.from(batchLines)
		.where(eq(batchLines.batchId, batchId))
		.orderBy(asc(batchLines.position))
		.all();

export function voidBatch(db: AppDb, id: string, reason: string, now: number): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const batch = t.select().from(batches).where(eq(batches.id, id)).get();
		if (!batch) throw new ValidationError({ batch: 'Batch not found' });
		if (batch.voidedAt !== null) return;
		const why = reason?.trim();
		if (!why) throw new ValidationError({ reason: 'Enter a reason' });
		const lineIds = linesOf(t, id).map((l) => l.id);
		const live = and(
			inArray(stockMovements.batchLineId, lineIds),
			eq(stockMovements.type, 'batch'),
			isNull(stockMovements.voidedAt)
		);
		const moved = t
			.select({ itemId: stockMovements.itemId })
			.from(stockMovements)
			.where(live)
			.all();
		t.update(stockMovements).set({ voidedAt: now, voidReason: why }).where(live).run();
		for (const itemId of new Set(moved.map((r) => r.itemId))) recomputeItem(t, itemId);
		voidProductMovementsForBatch(t, id, why, now);
		t.update(prepKits)
			.set({ status: 'waiting', usedByBatchId: null, closedAt: null })
			.where(eq(prepKits.usedByBatchId, id))
			.run();
		t.update(batches).set({ voidedAt: now, voidReason: why }).where(eq(batches.id, id)).run();
	});
}

function summaryOf(r: BatchRow, usedKits: boolean): BatchSummary {
	return {
		id: r.id,
		recipeId: r.recipeId,
		recipeName: r.recipeName,
		productId: r.productId,
		batches: r.batches,
		expectedYield: r.expectedYield,
		madeCount: r.madeCount,
		frozenCount: r.frozenCount,
		freshCount: r.madeCount - r.frozenCount,
		costCents: r.costCents,
		perItemCents: r.perItemCents,
		costIncomplete: r.costIncomplete,
		occurredAt: r.occurredAt,
		createdAt: r.createdAt,
		createdBy: r.createdBy,
		voided: r.voidedAt !== null,
		voidedAt: r.voidedAt,
		voidReason: r.voidReason,
		usedKits
	};
}

function lineOf(db: AppDb, row: BatchLineRow): BatchLine {
	const isItem = row.kind === 'ingredient' || row.kind === 'packaging';
	const unit = (row.unit as UnitId | null) ?? null;
	return {
		id: row.id,
		kind: row.kind,
		name:
			row.kind === 'kit'
				? `Prep kit (${batchesText(row.qty ?? 0)})`
				: ((isItem ? row.itemName : row.description) ?? ''),
		itemId: row.itemId,
		prepKitId: row.prepKitId,
		qty: row.qty,
		unit,
		amountText:
			isItem && unit && row.qty !== null ? `${formatQty(row.qty)} ${UNITS[unit].label}` : '',
		qtyBase: row.qtyBase,
		unitCostCents: row.unitCostCents,
		costCents: row.costCents ?? 0,
		warning:
			isItem && unit && row.qty !== null
				? lineWarning(
						db,
						{
							itemId: row.itemId,
							itemName: row.itemName ?? '',
							qty: row.qty,
							unit,
							qtyBase: row.qtyBase,
							unitCostCents: row.unitCostCents
						},
						'baked'
					)
				: null
	};
}

export function getBatch(db: AppDb, id: string): BatchDetail | null {
	const r = db.select().from(batches).where(eq(batches.id, id)).get();
	if (!r) return null;
	const lines = linesOf(db, id).map((row) => lineOf(db, row));
	const kitIds = lines.flatMap((l) => (l.kind === 'kit' && l.prepKitId ? [l.prepKitId] : []));
	const kitWarnings = kitIds.flatMap((k) => {
		const kit = getKit(db, k);
		return kit?.costIncomplete ? kit.warnings : [];
	});
	const product = r.productId
		? (db
				.select({ id: products.id, name: products.name })
				.from(products)
				.where(eq(products.id, r.productId))
				.get() ?? null)
		: null;
	return {
		...summaryOf(r, kitIds.length > 0),
		product,
		lines,
		kitIds,
		warnings: [
			...new Set([...kitWarnings, ...lines.flatMap((l) => (l.warning ? [l.warning] : []))])
		]
	};
}

/** Newest first. Voided batches only when asked. */
export function listBatches(
	db: AppDb,
	opts: { recipeId?: string; includeVoided?: boolean } = {}
): BatchSummary[] {
	const withKits = new Set(
		db
			.selectDistinct({ id: batchLines.batchId })
			.from(batchLines)
			.where(eq(batchLines.kind, 'kit'))
			.all()
			.map((r) => r.id)
	);
	return db
		.select()
		.from(batches)
		.where(
			and(
				opts.includeVoided ? undefined : isNull(batches.voidedAt),
				opts.recipeId ? eq(batches.recipeId, opts.recipeId) : undefined
			)
		)
		.orderBy(desc(batches.occurredAt), desc(batches.createdAt), desc(batches.id))
		.all()
		.map((r) => summaryOf(r, withKits.has(r.id)));
}

/** The multiplier of the recipe's newest live batch, or 1. */
export function lastMultiplier(db: AppDb, recipeId: string): number {
	return listBatches(db, { recipeId })[0]?.batches ?? 1;
}
