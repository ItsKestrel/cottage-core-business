import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, lots, recipeLines, recipeStages, recipes } from '../db/schema';
import { ValidationError } from '../errors';
import { recipeOutline, type OutlineLink, type OutlineStage } from '../recipes/outline';
import { unitsOf } from '../recipes/links';
import { DEFAULT_AMOUNT_UNIT } from '../recipes/recipes';
import { qtyBaseOf } from '../../recipe-cost';
import { snapBase } from '../../lot-amount';
import { UNITS, type Dimension, type UnitId } from '../../units';
import { lotUnitLabel as labelOf, type LotLocation } from './lots';
import { shownUnit } from './make-view';
import { mapSeq } from '../async';
import { replaying } from '../action-scope';

// Shared by planning and saving a Make session: where a session starts, the order its stages
// run in, and the setup a stored lot takes. No money here.

export const EPSILON = 1e-9;

export type StartLot = { lotId: string; qtyBase: number };

export type SessionStart = {
	recipeId: string;
	from: { kind: 'scratch'; batches: number } | { kind: 'lots'; stageId: string; lots: StartLot[] };
};

type LotRow = typeof lots.$inferSelect;

/** The start lots, checked: open lots of the start stage's item, each taken once. */
export type ResolvedStart = { stageId: string; lots: { row: LotRow; qtyBase: number }[] };

/**
 * A stage in the order it's made: a recipe's first-stage chains (the linked recipes it starts
 * from) come before that stage. `path` is the chain of links from the session's recipe to the
 * stage's recipe; links in later stages are ingredients and aren't part of this order.
 */
export type ChainNode = { stage: OutlineStage; path: OutlineLink[]; first: boolean };

export function chainOrder(stages: OutlineStage[], path: OutlineLink[] = []): ChainNode[] {
	const out: ChainNode[] = [];
	stages.forEach((stage, i) => {
		if (i === 0) for (const l of stage.links) out.push(...chainOrder(l.stages, [...path, l]));
		out.push({ stage, path, first: i === 0 });
	});
	return out;
}

/** Whether `prefix` (a chain of links from the session's recipe) is the start of `path`. */
export const pathWithin = (prefix: OutlineLink[], path: OutlineLink[]) =>
	prefix.length <= path.length && prefix.every((l, i) => path[i].lineKey === l.lineKey);

/**
 * Stopping inside a chain records only that chain's session, so with a start the stop's chain
 * has to be the one the start is in (or lead to it). Plans and saves share this rule.
 */
export const canStopAt = (stop: ChainNode, start: ChainNode | null) =>
	!start || pathWithin(stop.path, start.path);

/**
 * How much of a linked item a link line needs, in the item's base unit, at `batches` of the
 * recipe the line is in. From the line itself, so a re-sync of the item can't change it.
 */
export async function linkNeed(db: CoreDb, link: OutlineLink, batches: number): Promise<number> {
	const row = await db.select().from(recipeLines).where(eq(recipeLines.id, link.lineKey)).get();
	const item = await db.select().from(items).where(eq(items.id, link.itemId)).get();
	if (!row || !item) return 0;
	const perBatch = qtyBaseOf(row.qty ?? 0, row.unit as UnitId, unitsOf(item)) ?? 0;
	return round9(perBatch * batches);
}

/** Whether a stage is made inside this link's chain. */
export function inChain(link: OutlineLink, stageId: string): boolean {
	return chainOrder(link.stages).some((n) => n.stage.stageId === stageId);
}

/** A storing stage you can start a session from: not the session recipe's Finished stage. */
export const isStartStage = (n: ChainNode) =>
	n.stage.stores && n.stage.output !== null && (n.path.length > 0 || !n.stage.finished);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const round9 = (n: number) => Math.round(n * 1e9) / 1e9;

export async function requireRecipe(db: CoreDb, recipeId: string) {
	const r = await db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
	if (!r) throw new ValidationError({ recipe: 'Recipe not found' });
	return r;
}

/**
 * The session's batches of its recipe, and its checked start lots. Lots convert to batches by
 * their own factor (the recipe may have changed since); a start inside a linked chain divides by
 * that link's batches per batch of this recipe.
 */
export async function resolveStart(
	db: CoreDb,
	start: SessionStart
): Promise<{ batches: number; start: ResolvedStart | null }> {
	await requireRecipe(db, start.recipeId);
	const from = start.from;
	if (from?.kind === 'scratch') {
		if (!(isNum(from.batches) && from.batches > 0))
			throw new ValidationError({ batches: 'Enter how many batches' });
		return { batches: from.batches, start: null };
	}
	if (from?.kind !== 'lots') throw new ValidationError({ from: 'Choose where to start' });
	const outline = (await recipeOutline(db, start.recipeId, 1))!;
	const node = chainOrder(outline.blocks).find(
		(n) => n.stage.stageId === from.stageId && isStartStage(n)
	);
	if (!node) throw new ValidationError({ from: 'Choose a stage to start from' });
	if (!Array.isArray(from.lots) || from.lots.length === 0)
		throw new ValidationError({ lots: 'Pick a lot to start from' });
	const seen = new Set<string>();
	const picked = await mapSeq(from.lots, async (l) => {
		const row = await db.select().from(lots).where(eq(lots.id, l?.lotId)).get();
		if (!row || row.itemId !== node.stage.output!.itemId)
			throw new ValidationError({ lots: 'Pick lots from this stage' });
		// Finished work is recorded with what it used, even if that lot is gone or short here.
		const replay = replaying();
		if (row.voidedAt !== null || (row.status !== 'open' && !replay))
			throw new ValidationError({ lots: 'This lot is no longer available' });
		if (seen.has(row.id)) throw new ValidationError({ lots: 'Pick each lot once' });
		seen.add(row.id);
		if (!(isNum(l.qtyBase) && l.qtyBase > 0))
			throw new ValidationError({ lots: 'Enter how much you are using' });
		// All of the lot as it's shown (1675 g reads "1.68" kg) is all of it.
		const qtyBase = await useAllShown(db, row, l.qtyBase);
		if (replay) return { row, qtyBase };
		if (qtyBase > row.remainingBase + EPSILON)
			throw new ValidationError({ lots: 'That is more than the lot holds' });
		return { row, qtyBase: Math.min(qtyBase, row.remainingBase) };
	});
	const units = picked.reduce((s, p) => s + p.qtyBase / p.row.basePerBatch, 0);
	const perBatch = node.path.length ? node.path.at(-1)!.batches : 1;
	if (!(perBatch > 0)) throw new ValidationError({ from: 'Choose a stage to start from' });
	return { batches: units / perBatch, start: { stageId: from.stageId, lots: picked } };
}

/** An amount of a lot that reads the same as what the lot holds, as shown, is all of it. */
export const useAllShown = async (db: CoreDb, row: LotRow, qtyBase: number): Promise<number> =>
	snapBase(qtyBase, await shownUnit(db, row.itemId, row.unitLabel), row.remainingBase);

export type StoreSetup = {
	itemId: string;
	itemName: string;
	kit: boolean;
	dimension: Dimension;
	/** Base units in one batch; null for a weight or volume stage with no amount per batch yet. */
	basePerBatch: number | null;
	/** The singular unit a lot of it counts in: batch, a count label, g or ml. */
	unitLabel: string;
	/** True when the item still has open lots under a setup the stage no longer has. */
	stale: boolean;
};

const sameNumber = (a: number | null, b: number | null) =>
	a === b || (a !== null && b !== null && Math.abs(a - b) <= EPSILON);

async function openLotCount(db: CoreDb, itemId: string): Promise<number> {
	return (
		(
			await db
				.select({ n: sql<number>`count(*)` })
				.from(lots)
				.where(and(eq(lots.itemId, itemId), eq(lots.status, 'open'), isNull(lots.voidedAt)))
				.get()
		)?.n ?? 0
	);
}

/**
 * The setup a new lot from this stage takes. When the stored item's setup differs from the
 * stage's (the recipe changed while lots were open) and none of those lots are left, `sync`
 * re-syncs the item from the stage first; while some are open, new lots keep the item's setup.
 */
export async function storeSetup(
	db: CoreDb,
	stageId: string,
	opts: { sync: boolean } = { sync: false }
): Promise<StoreSetup | null> {
	const stage = await db.select().from(recipeStages).where(eq(recipeStages.id, stageId)).get();
	if (!stage?.stores || !stage.unitKind || !stage.outputItemId) return null;
	const item = await db.select().from(items).where(eq(items.id, stage.outputItemId)).get();
	if (!item) return null;
	const recipe = await requireRecipe(db, stage.recipeId);
	const dimension: Dimension = stage.unitKind;
	const basePerBatch =
		dimension === 'batch'
			? 1
			: dimension === 'count'
				? recipe.yieldCount
				: (stage.amountPerBatch ?? null);
	const countLabel = dimension === 'count' ? (stage.countLabel ?? null) : null;
	const differs =
		item.dimension !== dimension ||
		!sameNumber(item.basePerBatch, basePerBatch) ||
		(item.countLabel ?? null) !== countLabel;
	const fromItem: StoreSetup = {
		itemId: item.id,
		itemName: item.name,
		kit: stage.kit,
		dimension: item.dimension,
		basePerBatch: item.basePerBatch,
		unitLabel: labelOf(item.dimension, item.countLabel),
		stale: false
	};
	if (!differs) return fromItem;
	if ((await openLotCount(db, item.id)) > 0) return { ...fromItem, stale: true };
	if (opts.sync) {
		const shown = item.displayUnit as UnitId;
		const displayUnit: UnitId =
			dimension === 'batch'
				? 'batch'
				: dimension === 'count'
					? 'each'
					: UNITS[shown]?.dimension === dimension
						? shown
						: DEFAULT_AMOUNT_UNIT[dimension];
		await db
			.update(items)
			.set({ dimension, displayUnit, basePerBatch, countLabel })
			.where(eq(items.id, item.id))
			.run();
	}
	return { ...fromItem, dimension, basePerBatch, unitLabel: labelOf(dimension, countLabel) };
}

export const staleWarning = (itemName: string) =>
	`${itemName} is still stored under its old setup - new lots use it too`;

/** Where a new lot goes by default: where the item's latest lot went, else fridge (kits: pantry). */
export async function defaultLocation(
	db: CoreDb,
	itemId: string,
	kit: boolean
): Promise<LotLocation> {
	const last = await db
		.select({ location: lots.location })
		.from(lots)
		.where(and(eq(lots.itemId, itemId), isNull(lots.voidedAt)))
		.orderBy(desc(lots.occurredAt), desc(lots.createdAt))
		.get();
	return last?.location ?? (kit ? 'pantry' : 'fridge');
}
