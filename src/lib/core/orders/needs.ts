import { and, asc, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, orderBatches, orderLines, productLines, recipeStages, recipes } from '../db/schema';
import { listItems, type Item } from '../inventory/items';
import { producingStage, unitsOf } from '../recipes/links';
import { recipeOutline, type OutlineStage } from '../recipes/outline';
import { DEFAULT_AMOUNT_UNIT, stageBasePerBatch } from '../recipes/recipes';
import { qtyBaseOf } from '../../recipe-cost';
import { ParentDraw } from '../../variants';
import { extraNeeds } from './extras';
import { amountNumber, shownText, type Shown } from '../../lot-amount';
import { UNITS, formatQty, fromBase, type UnitId } from '../../units';
import { mapSeq } from '../async';

// What one order needs from the kitchen: batches per recipe and the ingredients they use, with
// what is short. Each order on its own (no planning across orders), and no money.

export type RecipeNeed = {
	recipeId: string;
	recipeName: string;
	/** The furthest stage the order needs of it; a session that stops there or later counts. */
	stageId: string;
	stagePosition: number;
	/** What the order uses of it, in the recipe stage's unit (e.g. 44 cookies). */
	neededBase: number;
	unitLabel: string;
	basePerBatch: number | null;
	/** ceil(neededBase / basePerBatch), or the owner's override. */
	batches: number;
	overridden: boolean;
	/** Made beyond what the order uses; 0 when basePerBatch is null. */
	extraBase: number;
	/** What the order has set aside of it, worked out like `neededBase` (not part of it). */
	setAsideBase: number;
	/**
	 * e.g. "44 cookies; 14 extra go to stock", or a warning when the batch size is unknown, then
	 * " · 6 cookies set aside" when some is set aside.
	 */
	text: string;
};

export type IngredientNeed = {
	itemId: string;
	itemName: string;
	neededBase: number;
	onHandBase: number;
	shortBase: number;
	unitLabel: string;
	amountText: string;
	onHandText: string;
	shortText: string | null;
	/** Its stock isn't tracked: listed for the amount, never short. */
	untracked: boolean;
};

export type OrderNeeds = {
	recipes: RecipeNeed[];
	ingredients: IngredientNeed[];
	warnings: string[];
	/** The order has lines and every one is fully set aside. */
	allSetAside: boolean;
};

const EPSILON = 1e-9;
const tidy = (n: number) => Math.round(n * 1e9) / 1e9;

type StageRow = typeof recipeStages.$inferSelect;
type ItemRow = typeof items.$inferSelect;

/** How a stage's stored amount reads; `measured` amounts (g, ml) keep their unit after "extra". */
type StageShown = Shown & { measured: boolean };

/**
 * One recipe stage's share of the order: how much of its stored item is still to make and how
 * much is set aside, and its batch size.
 */
type Slot = {
	stageId: string;
	position: number;
	base: number;
	held: number;
	basePerBatch: number | null;
	shown: StageShown;
};

function stageShown(stage: StageRow, out: ItemRow | undefined): StageShown {
	if (stage.unitKind === 'mass' || stage.unitKind === 'volume') {
		const u = out?.displayUnit as UnitId | undefined;
		const unit =
			u && UNITS[u]?.dimension === stage.unitKind ? u : DEFAULT_AMOUNT_UNIT[stage.unitKind];
		return { label: UNITS[unit].label, factor: UNITS[unit].toBase, measured: true };
	}
	if (stage.unitKind === 'count')
		return { label: stage.countLabel ?? UNITS.each.label, factor: 1, measured: false };
	return { label: UNITS.batch.label, factor: 1, measured: false };
}

function itemAmount(base: number, item: Item): string {
	const unit = item.displayUnit;
	return `${formatQty(fromBase(base, unit, item))} ${UNITS[unit].label}`;
}

/**
 * What one make of an outline takes, by item id in base units: direct lines summed, variant lines
 * sharing their parent (the largest need, counted parents rounded up). `unknown` names the lines
 * whose amount can't be worked out yet.
 */
export function outlineNeeds(stages: OutlineStage[]): {
	needs: Map<string, number>;
	unknown: string[];
} {
	const needs = new Map<string, number>();
	const unknown: string[] = [];
	const lines = [...outlineLines(stages)];
	const counted = new Set(lines.filter((l) => l.variant?.countParent).map((l) => l.itemId));
	const draw = new ParentDraw((id) => counted.has(id));
	for (const l of lines) {
		if (l.qtyBase === null) {
			unknown.push(l.itemName);
			continue;
		}
		const base = l.variant ? draw.take(l.itemId, l.qtyBase) : l.qtyBase;
		needs.set(l.itemId, (needs.get(l.itemId) ?? 0) + base);
	}
	return { needs, unknown };
}

/** Every ingredient line of an outline, its linked recipes' stages included. */
export function* outlineLines(stages: OutlineStage[]): Generator<OutlineStage['lines'][number]> {
	for (const s of stages) {
		yield* s.lines;
		for (const c of s.containers) yield* c.lines;
		for (const l of s.links) yield* outlineLines(l.stages);
	}
}

type RecipeRow = typeof recipes.$inferSelect;

export type ContentMake = {
	item: ItemRow;
	/** How much of the item one product holds, in its base unit; null when it can't convert. */
	perBase: number | null;
	/** The recipe and stage that make the item; null for a bought item or one nothing makes. */
	recipe: RecipeRow | null;
	stage: StageRow | null;
	basePerBatch: number | null;
};

/** A product's content lines in position order, with what makes each one. */
export async function productContents(db: CoreDb, productId: string): Promise<ContentMake[]> {
	const rows = await db
		.select({ line: productLines, item: items })
		.from(productLines)
		.innerJoin(items, eq(items.id, productLines.itemId))
		.where(and(eq(productLines.productId, productId), eq(productLines.kind, 'content')))
		.orderBy(asc(productLines.position))
		.all();
	return await mapSeq(rows, async ({ line, item }) => {
			const perBase = qtyBaseOf(line.qty, line.unit as UnitId, unitsOf(item));
			const producer = item.kind === 'made' ? await producingStage(db, item.id) : null;
			const recipe = producer
				? (await db.select().from(recipes).where(eq(recipes.id, producer.recipeId)).get() ?? null)
				: null;
			const stage = producer
				? (await db.select().from(recipeStages).where(eq(recipeStages.id, producer.stageId)).get() ??
					null)
				: null;
			const basePerBatch = recipe && stage ? stageBasePerBatch(stage, recipe.yieldCount) : null;
			return { item, perBase, recipe, stage, basePerBatch };
		});
}

/**
 * `made` (batches made so far per recipe, from `orderProgress`) counts the ingredients for the
 * batches still to make only; without it they are counted for every batch.
 */
export async function orderNeeds(
	db: CoreDb,
	orderId: string,
	opts: { made?: Map<string, number> } = {}
): Promise<OrderNeeds> {
	const warnings = new Set<string>();
	const cantWorkOut = (name: string) => warnings.add(`${name}: amount can't be worked out yet`);
	// recipeId -> slot key (a stage id, or 'custom') -> its share. Insertion order is line order.
	const slots = new Map<string, Map<string, Slot>>();
	const direct = new Map<string, number>();
	const recipeRows = new Map<string, typeof recipes.$inferSelect>();
	const recipeOf = async (id: string) => {
		if (!recipeRows.has(id)) {
			const r = await db.select().from(recipes).where(eq(recipes.id, id)).get();
			if (r) recipeRows.set(id, r);
		}
		return recipeRows.get(id);
	};
	const stagesOf = async (recipeId: string) =>
		await db
			.select()
			.from(recipeStages)
			.where(eq(recipeStages.recipeId, recipeId))
			.orderBy(asc(recipeStages.position))
			.all();
	const add = (recipeId: string, key: string, slot: Slot) => {
		const m = slots.get(recipeId) ?? new Map<string, Slot>();
		slots.set(recipeId, m);
		const cur = m.get(key);
		if (cur) {
			cur.base += slot.base;
			cur.held += slot.held;
		} else m.set(key, slot);
	};

	const lines = await db
		.select()
		.from(orderLines)
		.where(eq(orderLines.orderId, orderId))
		.orderBy(asc(orderLines.position))
		.all();
	for (const line of lines) {
		// What is set aside comes from stock: only the rest is made.
		const qty = line.qty - line.setAsideQty;
		const held = line.setAsideQty;
		if (line.kind === 'custom') {
			const r = line.recipeId ? await recipeOf(line.recipeId) : undefined;
			if (!r) continue;
			const last = (await stagesOf(r.id)).at(-1);
			if (!last) continue;
			// A custom line is that many finished items: one batch makes yieldCount of them.
			const asLast =
				last.stores && last.unitKind === 'count' ? (last.countLabel ?? UNITS.each.label) : null;
			add(r.id, asLast ? last.id : 'custom', {
				stageId: last.id,
				position: last.position,
				base: qty,
				held,
				basePerBatch: r.yieldCount,
				shown: { label: asLast ?? 'item', factor: 1, measured: false }
			});
			continue;
		}
		if (!line.productId) continue;
		// An archived product still has its contents.
		for (const c of await productContents(db, line.productId)) {
			const { item, perBase: per } = c;
			if (per === null) {
				if (qty > 0) cantWorkOut(item.name);
				continue;
			}
			const base = per * qty;
			if (item.kind !== 'made') {
				if (qty > 0) direct.set(item.id, (direct.get(item.id) ?? 0) + base);
				continue;
			}
			const { recipe: r, stage } = c;
			if (!r || !stage) {
				if (qty > 0) warnings.add(`${item.name}: no recipe makes it yet`);
				continue;
			}
			recipeRows.set(r.id, r);
			add(r.id, stage.id, {
				stageId: stage.id,
				position: stage.position,
				base,
				held: per * held,
				basePerBatch: c.basePerBatch,
				shown: stageShown(stage, item)
			});
		}
	}

	const overrides = new Map(
		(await db
			.select()
			.from(orderBatches)
			.where(eq(orderBatches.orderId, orderId))
			.all())
			.map((o) => [o.recipeId, o.batches])
	);

	const recipeNeeds: RecipeNeed[] = [];
	// The furthest stage each recipe is needed at: its ingredients count only up to there.
	const upTo = new Map<string, number>();
	for (const [recipeId, m] of slots) {
		const r = (await recipeOf(recipeId))!;
		// Only what is still to make; a recipe that is all set aside isn't needed.
		const all = [...m.entries()].filter(([, s]) => s.base > EPSILON);
		if (!all.length) continue;
		// The furthest stage reads the need; a finished-items custom slot gives way to a stage.
		const [, far] = all.reduce((a, b) =>
			b[1].position > a[1].position || (b[1].position === a[1].position && a[0] === 'custom')
				? b
				: a
		);
		let neededBase = far.base;
		let fraction = far.basePerBatch ? far.base / far.basePerBatch : 0;
		for (const [, s] of all) {
			if (s === far) continue;
			if (s.basePerBatch && far.basePerBatch) {
				neededBase += (s.base / s.basePerBatch) * far.basePerBatch;
				fraction += s.base / s.basePerBatch;
			} else warnings.add(`${r.name}: needed at more than one stage; check the batches`);
		}
		neededBase = tidy(neededBase);
		let setAsideBase = 0;
		for (const s of m.values()) {
			if (s === far) setAsideBase += s.held;
			else if (s.held > 0 && s.basePerBatch && far.basePerBatch)
				setAsideBase += (s.held / s.basePerBatch) * far.basePerBatch;
		}
		setAsideBase = tidy(setAsideBase);
		upTo.set(recipeId, far.position);
		const bpb = far.basePerBatch && far.basePerBatch > 0 ? far.basePerBatch : null;
		const override = overrides.get(recipeId);
		const batches =
			override ?? (bpb === null ? 0 : Math.max(0, Math.ceil(tidy(fraction) - EPSILON)));
		const made = bpb === null ? 0 : tidy(batches * bpb);
		const extraBase = bpb === null ? 0 : Math.max(0, tidy(made - neededBase));
		const shown = far.shown;
		const neededText = shownText(neededBase, shown);
		const extraText = shown.measured
			? shownText(extraBase, shown)
			: amountNumber(extraBase / shown.factor, shown.label);
		let text = neededText;
		if (bpb === null) text = `${neededText}; the recipe has no batch size yet`;
		else if (made < neededBase - EPSILON)
			text = `${neededText}; that many batches make ${shownText(made, shown)}`;
		else if (extraBase > EPSILON) {
			const one = !shown.measured && Math.abs(extraBase / shown.factor - 1) < EPSILON;
			text = `${neededText}; ${extraText} extra ${one ? 'goes' : 'go'} to stock`;
		}
		if (setAsideBase > EPSILON) text += ` · ${shownText(setAsideBase, shown)} set aside`;
		recipeNeeds.push({
			recipeId,
			recipeName: r.name,
			stageId: far.stageId,
			stagePosition: far.position,
			neededBase,
			unitLabel: shown.label,
			basePerBatch: bpb,
			batches,
			overridden: override !== undefined,
			extraBase,
			setAsideBase,
			text
		});
	}

	const needed = new Map(direct);
	// Free extras come from stock whatever has been made.
	for (const [itemId, base] of await extraNeeds(db, orderId))
		needed.set(itemId, (needed.get(itemId) ?? 0) + base);
	for (const need of recipeNeeds) {
		if (!(need.batches > 0)) {
			warnings.add(`${need.recipeName}: ingredients can't be worked out until it has a batch size`);
			continue;
		}
		const toMake = opts.made
			? tidy(Math.max(0, need.batches - (opts.made.get(need.recipeId) ?? 0)))
			: need.batches;
		if (!(toMake > EPSILON)) continue;
		const outline = await recipeOutline(db, need.recipeId, toMake, upTo.get(need.recipeId));
		if (!outline) continue;
		const one = outlineNeeds(outline.blocks);
		one.unknown.forEach(cantWorkOut);
		for (const [itemId, base] of one.needs) needed.set(itemId, (needed.get(itemId) ?? 0) + base);
	}

	const byId = new Map((await listItems(db, { includeArchived: true })).map((i) => [i.id, i]));
	const ingredients: IngredientNeed[] = [];
	for (const item of byId.values()) {
		const raw = needed.get(item.id);
		if (raw === undefined) continue;
		const neededBase = tidy(raw);
		const shortRaw = tidy(neededBase - item.onHandBase);
		const shortBase = !item.untracked && shortRaw > EPSILON ? shortRaw : 0;
		ingredients.push({
			itemId: item.id,
			itemName: item.name,
			neededBase,
			onHandBase: item.onHandBase,
			shortBase,
			unitLabel: UNITS[item.displayUnit].label,
			amountText: itemAmount(neededBase, item),
			onHandText: item.untracked ? 'not tracked' : itemAmount(item.onHandBase, item),
			shortText: shortBase > 0 ? `short ${itemAmount(shortBase, item)}` : null,
			untracked: item.untracked
		});
	}

	return {
		recipes: recipeNeeds,
		ingredients,
		warnings: [...warnings],
		allSetAside: lines.length > 0 && lines.every((l) => l.setAsideQty === l.qty)
	};
}
