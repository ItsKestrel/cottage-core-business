import { asc, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, recipeContainers, recipeSteps, recipeStages, recipes } from '../db/schema';
import { qtyBaseOf } from '../../recipe-cost';
import { renumber, type PreviewStage } from '../../recipe-stages';
import { UNITS, UnitConversionError, formatQty, toBase, type UnitId } from '../../units';
import { lineVariant, linesUpTo, producingStage, unitsOf } from './links';
import { DEFAULT_AMOUNT_UNIT, needsYieldText, stageBasePerBatch } from './recipes';
import { variantNeed, variantUnits } from '../../variants';
import { mapSeq } from '../async';

// What a recipe looks like to make, scaled to a number of batches. No money, ever: these
// shapes are what Make pages are built from.

export type OutlineLine = {
	key: string;
	itemId: string;
	itemName: string;
	/** The amount at this many batches, as a number, for callers that rescale it. */
	qty: number;
	amountText: string;
	unitLabel: string;
	/**
	 * In the item's base unit; null when the unit can't be converted yet. A variant line's is the
	 * parent it needs on its own: variants of one parent share it, so sum these with ParentDraw.
	 */
	qtyBase: number | null;
	warning: string | null;
	/** A line on a variant (itemId is its parent's; the amount and name are the variant's). */
	variant: { id: string; name: string; countParent: boolean } | null;
};

export type OutlineLink = {
	lineKey: string;
	itemId: string;
	itemName: string;
	qty: number;
	amountText: string;
	unitLabel: string;
	recipeId: string;
	recipeName: string;
	/** Batches of the linked recipe that make the amount needed. */
	batches: number;
	/** The linked recipe's stages, up to and including the one that stores the item. */
	stages: OutlineStage[];
};

export type OutlineStage = {
	/**
	 * Numbers run in render order: links in a recipe's first stage (a chain it starts from) come
	 * first, then the stage. A link in a later stage is an ingredient of that stage: its stages
	 * are shown inside it and are not numbered (null).
	 */
	number: number | null;
	stageId: string;
	recipeId: string;
	recipeName: string;
	name: string;
	stores: boolean;
	kit: boolean;
	finished: boolean;
	output: { itemId: string; name: string; unitLabel: string } | null;
	/** The stored amount expected at this many batches, in the item's base unit. */
	expectedBase: number | null;
	containers: { number: number; name: string; lines: OutlineLine[] }[];
	lines: OutlineLine[];
	steps: string[];
	links: OutlineLink[];
};

export type Outline = {
	recipeId: string;
	recipeName: string;
	batches: number;
	yieldCount: number;
	blocks: OutlineStage[];
};

type ItemRow = typeof items.$inferSelect;

function unitLabel(unit: UnitId, item: ItemRow): string {
	return unit === 'each' && item.countLabel ? item.countLabel : UNITS[unit].label;
}

function conversionWarning(item: ItemRow, qty: number, unit: UnitId): string | null {
	try {
		toBase(qty, unit, unitsOf(item));
		return null;
	} catch (e) {
		if (e instanceof UnitConversionError) return `${item.name}: ${e.message}`;
		throw e;
	}
}

async function stagesOf(
	db: CoreDb,
	recipeId: string,
	batches: number,
	upTo: number | undefined,
	/** Null: these stages are inside a later stage's link and take no numbers. */
	counter: { n: number } | null,
	path: ReadonlySet<string>
): Promise<OutlineStage[]> {
	const recipe = await db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
	if (!recipe) return [];
	const all = await db
		.select()
		.from(recipeStages)
		.where(eq(recipeStages.recipeId, recipeId))
		.orderBy(asc(recipeStages.position))
		.all();
	const lastPosition = all.at(-1)?.position;
	const firstPosition = all[0]?.position;
	const stageRows = all.filter((s) => upTo === undefined || s.position <= upTo);
	const containers = await db
		.select()
		.from(recipeContainers)
		.where(eq(recipeContainers.recipeId, recipeId))
		.orderBy(asc(recipeContainers.number))
		.all();
	const steps = await db
		.select()
		.from(recipeSteps)
		.where(eq(recipeSteps.recipeId, recipeId))
		.orderBy(asc(recipeSteps.position))
		.all();
	const rows = (await linesUpTo(db, recipeId, upTo)).sort((a, b) => a.position - b.position);
	const inner = new Set(path).add(recipeId);

	return await mapSeq(stageRows, async (s): Promise<OutlineStage> => {
		const links: OutlineLink[] = [];
		const loose: OutlineLine[] = [];
		const byContainer = new Map<string, OutlineLine[]>();
		for (const row of rows) {
			if (row.stageId !== s.id || row.kind !== 'ingredient' || !row.itemId) continue;
			const item = await db.select().from(items).where(eq(items.id, row.itemId)).get();
			if (!item) continue;
			const unit = row.unit as UnitId;
			const qty = (row.qty ?? 0) * batches;
			const v = await lineVariant(db, row);
			if (v) {
				const own = qtyBaseOf(row.qty ?? 0, unit, variantUnits(v));
				const need = variantNeed(own, v);
				const line: OutlineLine = {
					key: row.id,
					itemId: item.id,
					itemName: v.name,
					qty,
					amountText: formatQty(qty),
					unitLabel: unit === 'each' && v.countLabel ? v.countLabel : UNITS[unit].label,
					qtyBase: need === null ? null : need * batches,
					warning: v.needsYield
						? needsYieldText(v.name, item.name)
						: own === null
							? `${v.name}: pick a ${v.dimension === 'mass' ? 'weight' : v.dimension} unit`
							: null,
					variant: { id: v.id, name: v.name, countParent: item.dimension === 'count' }
				};
				if (row.containerId && containers.some((c) => c.id === row.containerId)) {
					const list = byContainer.get(row.containerId) ?? [];
					byContainer.set(row.containerId, list.concat(line));
				} else loose.push(line);
				continue;
			}
			const perBatch = qtyBaseOf(row.qty ?? 0, unit, unitsOf(item));
			const qtyBase = perBatch === null ? null : perBatch * batches;
			const shown = {
				itemId: item.id,
				itemName: item.name,
				qty,
				amountText: formatQty(qty),
				unitLabel: unitLabel(unit, item)
			};
			const producer = item.kind === 'made' ? await producingStage(db, item.id) : null;
			const factor = item.basePerBatch;
			if (
				producer &&
				!inner.has(producer.recipeId) &&
				qtyBase !== null &&
				factor !== null &&
				factor > 0
			) {
				const linkBatches = qtyBase / factor;
				const name = (await db
					.select({ name: recipes.name })
					.from(recipes)
					.where(eq(recipes.id, producer.recipeId))
					.get())!.name;
				links.push({
					lineKey: row.id,
					...shown,
					recipeId: producer.recipeId,
					recipeName: name,
					batches: linkBatches,
					stages: await stagesOf(
						db,
						producer.recipeId,
						linkBatches,
						producer.position,
						s.position === firstPosition ? counter : null,
						inner
					)
				});
				continue;
			}
			// A made item is used from its lots, through a link. One that can't link (its stage
			// has no amount per batch yet) isn't deducted as a plain line: it says why instead.
			const made = item.kind === 'made';
			const line: OutlineLine = {
				key: row.id,
				...shown,
				qtyBase: made ? null : qtyBase,
				warning:
					conversionWarning(item, row.qty ?? 0, unit) ??
					(made ? `${item.name}: add how much one batch makes to use it from stock` : null),
				variant: null
			};
			if (row.containerId && containers.some((c) => c.id === row.containerId)) {
				const list = byContainer.get(row.containerId) ?? [];
				byContainer.set(row.containerId, list.concat(line));
			} else loose.push(line);
		}

		const out = s.outputItemId
			? await db.select().from(items).where(eq(items.id, s.outputItemId)).get()
			: undefined;
		let output: OutlineStage['output'] = null;
		if (s.stores && out) {
			let label: string = UNITS.batch.label;
			if (s.unitKind === 'count') label = s.countLabel ?? UNITS.each.label;
			else if (s.unitKind === 'mass' || s.unitKind === 'volume') {
				const u = out.displayUnit as UnitId;
				label =
					UNITS[u]?.dimension === s.unitKind ? UNITS[u].label : DEFAULT_AMOUNT_UNIT[s.unitKind];
			}
			output = { itemId: out.id, name: out.name, unitLabel: label };
		}
		const basePerBatch = stageBasePerBatch(s, recipe.yieldCount);

		return {
			// First-stage links render first, so they take their numbers before this stage does.
			number: counter ? ++counter.n : null,
			stageId: s.id,
			recipeId,
			recipeName: recipe.name,
			name: s.name,
			stores: s.stores,
			kit: s.kit,
			finished: s.position === lastPosition,
			output,
			expectedBase: basePerBatch === null ? null : basePerBatch * batches,
			containers: containers
				.filter((c) => c.stageId === s.id)
				.map((c) => ({ number: c.number, name: c.name, lines: byContainer.get(c.id) ?? [] })),
			lines: loose,
			steps: steps.filter((x) => x.stageId === s.id).map((x) => x.text),
			links
		};
	});
}

/**
 * A recipe's stages to make, scaled to `batches`, with linked recipes expanded in place. With
 * `upTo`, only the stages up to and including that stage position.
 */
export async function recipeOutline(
	db: CoreDb,
	recipeId: string,
	batches: number,
	upTo?: number
): Promise<Outline | null> {
	const recipe = await db.select().from(recipes).where(eq(recipes.id, recipeId)).get();
	if (!recipe) return null;
	return {
		recipeId,
		recipeName: recipe.name,
		batches,
		yieldCount: recipe.yieldCount * batches,
		blocks: await stagesOf(db, recipeId, batches, upTo, { n: 0 }, new Set())
	};
}

/**
 * An outline's stages in the shape the card components draw (src/lib/recipe-stages.ts): plain
 * data for a page, with the "(1 batch = N)" note on a stored amount and steps counted on.
 */
export function outlinePreview(stages: OutlineStage[]): PreviewStage[] {
	const convert = (st: OutlineStage): PreviewStage => {
		let output: PreviewStage['output'] = null;
		if (st.output) {
			const label = st.output.unitLabel;
			const measure = (Object.values(UNITS) as (typeof UNITS)[UnitId][]).find(
				(u) => u.label === label && (u.dimension === 'mass' || u.dimension === 'volume')
			);
			let note: string | undefined;
			if (st.expectedBase !== null && label !== UNITS.batch.label)
				note = `(1 batch = ${formatQty(measure ? st.expectedBase / measure.toBase : st.expectedBase)}${measure ? ` ${label}` : ''})`;
			output = { name: st.output.name, unitLabel: label, note };
		}
		const line = (l: OutlineLine) => ({ ...l, warning: l.warning });
		return {
			number: st.number,
			name: st.name,
			stores: st.stores,
			finished: st.finished,
			output,
			containers: st.containers.map((c) => ({ ...c, lines: c.lines.map(line) })),
			lines: st.lines.map(line),
			steps: st.steps,
			links: st.links.map((l) => ({ ...l, stages: l.stages.map(convert) }))
		};
	};
	return renumber(stages.map(convert));
}
