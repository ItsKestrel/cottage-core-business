import { and, asc, eq, lte } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items, recipeLines, recipeStages, recipes } from '../db/schema';
import { avgCostAt } from '../inventory/ledger';
import { costRecipe, qtyBaseOf, type CostLine, type RecipeCost } from '../../recipe-cost';
import type { ItemUnits, UnitId } from '../../units';

type ItemRow = typeof items.$inferSelect;
type LineRow = typeof recipeLines.$inferSelect;

export const unitsOf = (i: ItemRow): ItemUnits => ({
	dimension: i.dimension,
	gramsPerMl: i.gramsPerMl,
	gramsPerEach: i.gramsPerEach,
	basePerBatch: i.basePerBatch
});

/** The recipe stage that stores a made item, or null when no stage does. */
export function producingStage(
	db: AppDb,
	itemId: string
): { recipeId: string; stageId: string; position: number } | null {
	const s = db
		.select({
			recipeId: recipeStages.recipeId,
			stageId: recipeStages.id,
			position: recipeStages.position
		})
		.from(recipeStages)
		.where(eq(recipeStages.outputItemId, itemId))
		.get();
	return s ?? null;
}

/** A recipe's lines, in stage then line order, up to and including a stage position. */
export function linesUpTo(db: AppDb, recipeId: string, position?: number): LineRow[] {
	return db
		.select({ line: recipeLines })
		.from(recipeLines)
		.innerJoin(recipeStages, eq(recipeStages.id, recipeLines.stageId))
		.where(
			and(
				eq(recipeLines.recipeId, recipeId),
				position === undefined ? undefined : lte(recipeStages.position, position)
			)
		)
		.orderBy(asc(recipeStages.position), asc(recipeLines.position))
		.all()
		.map((r) => r.line);
}

/**
 * Whether a line of `itemId` in recipe `recipeId` would make that recipe use itself: the item's
 * producing recipe is this one, or uses (up to the producing stage) something that leads back.
 * `ownItems` are items the recipe is about to store, counted as its own before they're saved.
 */
export function wouldLoop(
	db: AppDb,
	recipeId: string,
	itemId: string,
	ownItems: ReadonlySet<string> = new Set()
): boolean {
	const seen = new Set<string>();
	const visit = (id: string): boolean => {
		if (ownItems.has(id)) return true;
		const p = producingStage(db, id);
		if (!p) return false;
		if (p.recipeId === recipeId) return true;
		if (seen.has(p.stageId)) return false;
		seen.add(p.stageId);
		return linesUpTo(db, p.recipeId, p.position).some((l) => l.itemId !== null && visit(l.itemId));
	};
	return visit(itemId);
}

export type ItemCost = { centsPerBase: number; incomplete: boolean };

/**
 * What one base unit of an item costs: its average, or for a never-made item its recipe. A No
 * cost item costs 0, and that counts as a cost.
 */
export function itemCost(
	db: AppDb,
	item: ItemRow,
	at?: number,
	visited = new Set<string>()
): ItemCost {
	if (item.noCost) return { centsPerBase: 0, incomplete: false };
	const avg = at === undefined ? item.avgCostCentsPerBase : avgCostAt(db, item.id, at);
	if (avg > 0 || item.kind !== 'made') return { centsPerBase: avg, incomplete: !(avg > 0) };
	return rolledUpCost(db, item, at, visited);
}

function rolledUpCost(db: AppDb, item: ItemRow, at: number | undefined, visited: Set<string>) {
	const none: ItemCost = { centsPerBase: 0, incomplete: true };
	const p = producingStage(db, item.id);
	if (!p || visited.has(item.id) || !(item.basePerBatch && item.basePerBatch > 0)) return none;
	const recipe = db.select().from(recipes).where(eq(recipes.id, p.recipeId)).get();
	if (!recipe) return none;
	const next = new Set(visited).add(item.id);
	const rolled = rollUp(db, linesUpTo(db, p.recipeId, p.position), recipe.yieldCount, at, next);
	const cost = rolled.cost;
	// $0 with no ingredient to account for it (nothing added yet, or only $0 extras) is unknown;
	// $0 from No cost ingredients is a cost.
	const nothingCosted =
		!(cost.batchCents > 0) && !rolled.lines.some((l) => l.kind === 'ingredient');
	return {
		centsPerBase: cost.batchCents / item.basePerBatch,
		incomplete: cost.missingCost || nothingCosted
	};
}

/**
 * The cost of a made item per base unit: its average (`avgCostAt` when `at` is given) when it
 * has one, else its producing recipe rolled up to and including the producing stage, divided
 * by its base per batch.
 */
export function madeItemCost(db: AppDb, itemId: string, at?: number): ItemCost {
	const item = db.select().from(items).where(eq(items.id, itemId)).get();
	return item ? itemCost(db, item, at) : { centsPerBase: 0, incomplete: true };
}

export type RolledLine =
	| { kind: 'extra'; row: LineRow }
	| {
			kind: 'ingredient';
			row: LineRow;
			item: ItemRow;
			units: ItemUnits;
			qtyBase: number | null;
			cost: ItemCost;
	  };

/** Costs recipe lines, with made items costed through their own recipes. */
export function rollUp(
	db: AppDb,
	rows: LineRow[],
	yieldCount: number,
	at?: number,
	visited = new Set<string>()
): { lines: RolledLine[]; cost: RecipeCost } {
	const lines: RolledLine[] = [];
	const costLines: CostLine[] = [];
	for (const row of rows) {
		const per = row.per === 'item' ? 'item' : 'batch';
		if (row.kind === 'extra') {
			lines.push({ kind: 'extra', row });
			costLines.push({ kind: 'extra', cents: row.costCents ?? 0, per });
			continue;
		}
		const item = db.select().from(items).where(eq(items.id, row.itemId!)).get()!;
		const units = unitsOf(item);
		const qtyBase = qtyBaseOf(row.qty ?? 0, row.unit as UnitId, units);
		const cost = itemCost(db, item, at, visited);
		lines.push({ kind: 'ingredient', row, item, units, qtyBase, cost });
		costLines.push({
			kind: 'ingredient',
			qtyBase,
			per,
			centsPerBase: cost.centsPerBase,
			hasCost: cost.centsPerBase > 0 || !cost.incomplete,
			incomplete: cost.incomplete
		});
	}
	return { lines, cost: costRecipe(costLines, yieldCount) };
}
