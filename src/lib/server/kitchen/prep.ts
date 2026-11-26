import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { AppDb } from '../db';
import { prepKitLines, prepKits, stockMovements, writeOffs } from '../db/schema';
import { ValidationError } from '../errors';
import { getItem } from '../inventory/items';
import { avgCostAt, recomputeItem, recordDerivedMovement } from '../inventory/ledger';
import { getRecipe, type RecipeDetail, type RecipeDetailLine } from '../recipes/recipes';
import { getSettings } from '../settings';
import { businessDate } from '../../dates';
import { recipeWarnings } from '../../recipe-cost';
import { UNITS, UnitConversionError, formatQty, toBase, type UnitId } from '../../units';

export type PrepSheetLine = {
	itemId: string;
	itemName: string;
	amountText: string;
	unitLabel: string;
	qty: number;
	unit: UnitId;
	qtyBase: number | null;
	warning: string | null;
};

export type PrepSheet = {
	recipeId: string;
	recipeName: string;
	batches: number;
	combined: boolean;
	sets: {
		label: string;
		containers: { number: number; name: string; lines: PrepSheetLine[] }[];
	}[];
	warnings: string[];
};

export type KitStatus = 'waiting' | 'used' | 'returned' | 'tossed';

export type KitLine = {
	id: string;
	itemId: string | null;
	itemName: string;
	qty: number;
	unit: UnitId;
	amountText: string;
	unitLabel: string;
	/** Null when the unit couldn't be converted at prep time; the line was not deducted. */
	qtyBase: number | null;
	unitCostCents: number | null;
	costCents: number;
	warning: string | null;
};

export type KitSummary = {
	id: string;
	recipeId: string;
	recipeName: string;
	batches: number;
	combined: boolean;
	status: KitStatus;
	costCents: number;
	costIncomplete: boolean;
	usedByBatchId: string | null;
	occurredAt: number;
	closedAt: number | null;
	createdAt: number;
	createdBy: string | null;
	voided: boolean;
	voidReason: string | null;
};

export type KitDetail = KitSummary & {
	containers: { number: number | null; name: string; lines: KitLine[] }[];
	warnings: string[];
};

type ContainerLine = Extract<RecipeDetailLine, { kind: 'ingredient' | 'packaging' }> & {
	container: { number: number; name: string };
};

const BATCHES_MESSAGE = 'Batches must be a whole number from 1 to 100';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkBatches(batches: number): void {
	if (!(Number.isInteger(batches) && batches >= 1 && batches <= 100))
		throw new ValidationError({ batches: BATCHES_MESSAGE });
}

function loadRecipe(db: AppDb, recipeId: string): RecipeDetail {
	const recipe = getRecipe(db, recipeId);
	if (!recipe) throw new ValidationError({ recipe: 'Recipe not found' });
	return recipe;
}

/** The recipe's ingredient lines that live in a container, in container then recipe order. */
function containerLines(recipe: RecipeDetail): ContainerLine[] {
	const byId = new Map(recipe.containers.map((c) => [c.id, c]));
	const out: ContainerLine[] = [];
	for (const line of recipe.lines) {
		if (line.kind !== 'ingredient' || !line.containerId) continue;
		const container = byId.get(line.containerId);
		if (container) out.push({ ...line, container });
	}
	return out.sort((a, b) => a.container.number - b.container.number);
}

function groupByContainer<L>(
	rows: { number: number | null; name: string; line: L }[]
): { number: number | null; name: string; lines: L[] }[] {
	const groups: { number: number | null; name: string; lines: L[] }[] = [];
	for (const r of rows) {
		const last = groups.at(-1);
		if (last && last.number === r.number && last.name === r.name) last.lines.push(r.line);
		else groups.push({ number: r.number, name: r.name, lines: [r.line] });
	}
	return groups;
}

function sheetLine(line: ContainerLine, mult: number): PrepSheetLine {
	const qty = line.qty * mult;
	return {
		itemId: line.itemId,
		itemName: line.itemName,
		amountText: formatQty(qty),
		unitLabel: UNITS[line.unit].label,
		qty,
		unit: line.unit,
		qtyBase: line.qtyBase === null ? null : line.qtyBase * mult,
		warning: line.warning
	};
}

export function prepSheet(
	db: AppDb,
	recipeId: string,
	batches: number,
	combined: boolean,
	occurredAt: number = Date.now()
): PrepSheet {
	checkBatches(batches);
	const recipe = loadRecipe(db, recipeId);
	const lines = containerLines(recipe);
	const containersAt = (mult: number) =>
		groupByContainer(
			lines.map((l) => ({
				number: l.container.number,
				name: l.container.name,
				line: sheetLine(l, mult)
			}))
		).map((g) => ({ number: g.number as number, name: g.name, lines: g.lines }));
	const sets =
		combined && batches > 1
			? [{ label: `All ${batches} batches`, containers: containersAt(batches) }]
			: Array.from({ length: batches }, (_, i) => ({
					label: `Batch ${i + 1}`,
					containers: containersAt(1)
				}));
	const warnings: string[] = recipeWarnings(
		lines.map((l) => ({
			kind: l.kind,
			itemId: l.itemId,
			itemName: l.itemName,
			qty: l.qty,
			unit: l.unit,
			per: l.per,
			units: l.units,
			onHandBase: l.onHandBase
		})),
		recipe.yieldCount,
		batches
	).map((w) => w.message);
	const noCost = new Set<string>();
	for (const l of lines)
		if (l.qtyBase !== null && !noCost.has(l.itemId) && !(avgCostAt(db, l.itemId, occurredAt) > 0)) {
			noCost.add(l.itemId);
			warnings.push(`${l.itemName}: no cost yet`);
		}
	return { recipeId, recipeName: recipe.name, batches, combined, sets, warnings };
}

export function markPrepped(
	db: AppDb,
	input: {
		recipeId: string;
		batches: number;
		combined: boolean;
		occurredAt: number;
		userId: string | null;
	}
): string[] {
	checkBatches(input.batches);
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const recipe = loadRecipe(t, input.recipeId);
		const lines = containerLines(recipe);
		if (lines.length === 0)
			throw new ValidationError({ recipe: 'This recipe has no prep containers' });

		// Average costs as they stood on the prep date; prep rows never feed the average.
		const unitCosts = new Map<string, number>();
		for (const l of lines)
			if (!unitCosts.has(l.itemId))
				unitCosts.set(l.itemId, avgCostAt(t, l.itemId, input.occurredAt));

		const kits = input.combined ? [input.batches] : Array.from({ length: input.batches }, () => 1);
		const now = Date.now();
		return kits.map((mult, k) => {
			const kitId = crypto.randomUUID();
			const planned = lines.map((l, position) => {
				const unitCostCents = unitCosts.get(l.itemId)!;
				const qtyBase = l.qtyBase === null ? null : l.qtyBase * mult;
				return {
					id: crypto.randomUUID(),
					kitId,
					position,
					containerNumber: l.container.number,
					containerName: l.container.name,
					itemId: l.itemId,
					itemName: l.itemName,
					qty: l.qty * mult,
					unit: l.unit,
					qtyBase,
					unitCostCents,
					costCents: qtyBase === null ? 0 : qtyBase * unitCostCents
				};
			});
			t.insert(prepKits)
				.values({
					id: kitId,
					recipeId: recipe.id,
					recipeName: recipe.name,
					batches: mult,
					combined: input.combined,
					status: 'waiting',
					costCents: planned.reduce((sum, l) => sum + l.costCents, 0),
					costIncomplete: planned.some((l) => l.qtyBase === null || !(l.unitCostCents > 0)),
					occurredAt: input.occurredAt,
					// Distinct times keep the kits in Batch 1..N order.
					createdAt: now + k,
					createdBy: input.userId
				})
				.run();
			for (const line of planned) {
				t.insert(prepKitLines).values(line).run();
				// A zero amount would be a no-op row; an unconvertible unit is not deducted.
				if (line.qtyBase === null || !(line.qtyBase > 0)) continue;
				recordDerivedMovement(t, {
					itemId: line.itemId,
					type: 'prep',
					qtyBase: -line.qtyBase,
					unitCostCents: line.unitCostCents,
					occurredAt: input.occurredAt,
					createdBy: input.userId,
					prepKitLineId: line.id
				});
			}
			return kitId;
		});
	});
}

type KitRow = typeof prepKits.$inferSelect;
type KitLineRow = typeof prepKitLines.$inferSelect;

function summaryOf(r: KitRow): KitSummary {
	return {
		id: r.id,
		recipeId: r.recipeId,
		recipeName: r.recipeName,
		batches: r.batches,
		combined: r.combined,
		status: r.status,
		costCents: r.costCents,
		costIncomplete: r.costIncomplete,
		usedByBatchId: r.usedByBatchId,
		occurredAt: r.occurredAt,
		closedAt: r.closedAt,
		createdAt: r.createdAt,
		createdBy: r.createdBy,
		voided: r.voidedAt !== null,
		voidReason: r.voidReason
	};
}

/** The stored fields of a kit or batch line that explain a gap in its cost. */
export type SnapshotLine = {
	itemId: string | null;
	itemName: string;
	qty: number;
	unit: string;
	qtyBase: number | null;
	unitCostCents: number | null;
};

/** Why a line wasn't deducted, worded like the recipe's conversion warning. */
export function lineWarning(db: AppDb, row: SnapshotLine, when = 'prepped'): string | null {
	if (row.qtyBase !== null) return row.unitCostCents ? null : `${row.itemName}: no cost yet`;
	const unit = row.unit as UnitId;
	const item = row.itemId ? getItem(db, row.itemId) : null;
	if (item) {
		try {
			toBase(row.qty, unit, item);
		} catch (e) {
			if (!(e instanceof UnitConversionError)) throw e;
			return `${row.itemName}: ${e.message}`;
		}
	}
	// The item has since been given a conversion; the kit still wasn't deducted for it.
	return `${row.itemName}: Not taken from stock - ${UNITS[unit].label} couldn't be converted when ${when}`;
}

function kitLinesOf(db: AppDb, kitId: string): KitLineRow[] {
	return db
		.select()
		.from(prepKitLines)
		.where(eq(prepKitLines.kitId, kitId))
		.orderBy(asc(prepKitLines.position))
		.all();
}

export function getKit(db: AppDb, id: string): KitDetail | null {
	const r = db.select().from(prepKits).where(eq(prepKits.id, id)).get();
	if (!r) return null;
	const rows = kitLinesOf(db, id);
	const lines = rows.map((row) => {
		const unit = row.unit as UnitId;
		const line: KitLine = {
			id: row.id,
			itemId: row.itemId,
			itemName: row.itemName,
			qty: row.qty,
			unit,
			amountText: formatQty(row.qty),
			unitLabel: UNITS[unit].label,
			qtyBase: row.qtyBase,
			unitCostCents: row.unitCostCents,
			costCents: row.costCents ?? 0,
			warning: lineWarning(db, row)
		};
		return { number: row.containerNumber, name: row.containerName ?? '', line };
	});
	const containers = groupByContainer(lines);
	return {
		...summaryOf(r),
		containers,
		warnings: [...new Set(lines.flatMap((l) => (l.line.warning ? [l.line.warning] : [])))]
	};
}

/** Live (unvoided) kits. Waiting kits oldest first, closed kits newest closed first. */
export function listKits(
	db: AppDb,
	opts: { status?: 'waiting' | 'closed'; recipeId?: string } = {}
): KitSummary[] {
	const where = and(
		isNull(prepKits.voidedAt),
		opts.status === 'waiting' ? eq(prepKits.status, 'waiting') : undefined,
		opts.status === 'closed' ? ne(prepKits.status, 'waiting') : undefined,
		opts.recipeId ? eq(prepKits.recipeId, opts.recipeId) : undefined
	);
	const rows = db
		.select()
		.from(prepKits)
		.where(where)
		.orderBy(asc(prepKits.occurredAt), asc(prepKits.createdAt), asc(prepKits.id))
		.all()
		.map(summaryOf);
	const waiting = rows.filter((k) => k.status === 'waiting');
	const closed = rows
		.filter((k) => k.status !== 'waiting')
		.sort((a, b) => (b.closedAt ?? b.occurredAt) - (a.closedAt ?? a.occurredAt));
	return [...waiting, ...closed];
}

export function waitingKitsFor(db: AppDb, recipeId: string): KitSummary[] {
	return listKits(db, { status: 'waiting', recipeId });
}

/**
 * When something done with a kit may be recorded. Its business day may not be before the kit's;
 * on the same day it is kept just after the kit (a backdated day is noon, the kit may be later),
 * so the ledger always reads prep, then what followed.
 */
export function notBeforeKit(db: AppDb, kitAt: number, at: number, message: string): number {
	const timeZone = getSettings(db)?.timezone ?? 'UTC';
	const day = (ms: number) => {
		const d = businessDate(new Date(ms), timeZone);
		return d.year * 10000 + d.month * 100 + d.day;
	};
	if (day(at) < day(kitAt)) throw new ValidationError({ occurredAt: message });
	return Math.max(at, kitAt + 1);
}

function waitingKit(
	db: AppDb,
	id: string,
	message: string,
	occurredAt: number
): { kit: KitRow; at: number } {
	const kit = db.select().from(prepKits).where(eq(prepKits.id, id)).get();
	if (!kit) throw new ValidationError({ kit: 'Kit not found' });
	if (kit.status !== 'waiting' || kit.voidedAt !== null)
		throw new ValidationError({ kit: message });
	return { kit, at: notBeforeKit(db, kit.occurredAt, occurredAt, "Can't be before the prep date") };
}

export function returnKit(
	db: AppDb,
	id: string,
	input: { occurredAt: number; userId: string | null }
): void {
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const { at } = waitingKit(t, id, 'Only a waiting kit can be returned', input.occurredAt);
		for (const line of kitLinesOf(t, id)) {
			if (line.itemId === null || line.qtyBase === null || !(line.qtyBase > 0)) continue;
			// Same kit line id as its prep row; at the kit's cost, never feeding the average.
			recordDerivedMovement(t, {
				itemId: line.itemId,
				type: 'kit_return',
				qtyBase: line.qtyBase,
				unitCostCents: line.unitCostCents,
				occurredAt: at,
				createdBy: input.userId,
				prepKitLineId: line.id
			});
		}
		t.update(prepKits).set({ status: 'returned', closedAt: at }).where(eq(prepKits.id, id)).run();
	});
}

export function tossKit(
	db: AppDb,
	id: string,
	input: { occurredAt: number; userId: string | null; reason: string }
): void {
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const { kit, at } = waitingKit(t, id, 'Only a waiting kit can be tossed', input.occurredAt);
		t.insert(writeOffs)
			.values({
				id: crypto.randomUUID(),
				kind: 'tossed',
				subject: 'prep_kit',
				prepKitId: id,
				qty: kit.batches,
				costCents: kit.costCents,
				retailCents: null,
				reason: input.reason?.trim() ?? '',
				occurredAt: at,
				createdAt: Date.now(),
				createdBy: input.userId
			})
			.run();
		t.update(prepKits).set({ status: 'tossed', closedAt: at }).where(eq(prepKits.id, id)).run();
	});
}

/** Voids a waiting kit with a reason: its prepped stock goes back. A used kit goes with its batch. */
export function voidKit(db: AppDb, id: string, reason: string, now: number): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const kit = t.select().from(prepKits).where(eq(prepKits.id, id)).get();
		if (!kit) throw new ValidationError({ kit: 'Kit not found' });
		if (kit.voidedAt !== null) return;
		if (kit.status === 'used')
			throw new ValidationError({ kit: 'A used kit is voided by voiding its batch' });
		if (kit.status !== 'waiting')
			throw new ValidationError({ kit: 'Only a waiting kit can be voided' });
		if (!reason?.trim()) throw new ValidationError({ reason: 'Enter a reason' });
		const why = reason.trim();
		const live = and(
			inArray(
				stockMovements.prepKitLineId,
				kitLinesOf(t, id).map((l) => l.id)
			),
			eq(stockMovements.type, 'prep'),
			isNull(stockMovements.voidedAt)
		);
		const items = t
			.select({ itemId: stockMovements.itemId })
			.from(stockMovements)
			.where(live)
			.all();
		t.update(stockMovements).set({ voidedAt: now, voidReason: why }).where(live).run();
		t.update(prepKits).set({ voidedAt: now, voidReason: why }).where(eq(prepKits.id, id)).run();
		for (const itemId of new Set(items.map((r) => r.itemId))) recomputeItem(t, itemId);
	});
}

/**
 * Undoes a return or toss tapped by mistake: the kit is still there, so it waits again. A return's
 * stock rows are voided (the ingredients go back out; the prep deduction stands); a toss's
 * write-off is voided. Both stay in the database with the reason.
 */
export function undoKitClose(db: AppDb, id: string, reason: string, now: number): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const kit = t.select().from(prepKits).where(eq(prepKits.id, id)).get();
		if (!kit) throw new ValidationError({ kit: 'Kit not found' });
		if (kit.voidedAt !== null || (kit.status !== 'returned' && kit.status !== 'tossed'))
			throw new ValidationError({ kit: 'Only a returned or tossed kit can be undone' });
		if (!reason?.trim()) throw new ValidationError({ reason: 'Enter a reason' });
		const why = reason.trim();
		const itemIds = new Set<string>();
		if (kit.status === 'returned') {
			const lineIds = kitLinesOf(t, id).map((l) => l.id);
			if (lineIds.length) {
				const live = and(
					inArray(stockMovements.prepKitLineId, lineIds),
					eq(stockMovements.type, 'kit_return'),
					isNull(stockMovements.voidedAt)
				);
				for (const r of t
					.select({ itemId: stockMovements.itemId })
					.from(stockMovements)
					.where(live)
					.all())
					itemIds.add(r.itemId);
				t.update(stockMovements).set({ voidedAt: now, voidReason: why }).where(live).run();
			}
		} else {
			t.update(writeOffs)
				.set({ voidedAt: now, voidReason: why })
				.where(and(eq(writeOffs.prepKitId, id), isNull(writeOffs.voidedAt)))
				.run();
		}
		t.update(prepKits).set({ status: 'waiting', closedAt: null }).where(eq(prepKits.id, id)).run();
		for (const itemId of itemIds) recomputeItem(t, itemId);
	});
}
