import { fail, redirect } from '@sveltejs/kit';
import type { AppDb } from '../db';
import { ValidationError } from '../errors';
import { and, eq, lte } from 'drizzle-orm';
import { itemVariants, recipeStages, recipes } from '../db/schema';
import { listItems } from '../inventory/items';
import { getSettings } from '../settings';
import { linesUpTo, madeItemCost, producingStage, wouldLoop } from './links';
import { recipeOutline } from './outline';
import { listRecipeCategories } from './categories';
import { saveRecipe, VARIANT_ID } from './recipes';
import { variantUnits, type VariantOf } from '../../variants';
import { newRecipeDraft, type RecipeDraft } from '../../recipe-draft';
import type { LinkPreview } from '../../recipe-stages';
import { UNITS, unitsFor, type ItemUnits, type UnitId } from '../../units';

export type EditorItem = {
	id: string;
	name: string;
	kind: 'ingredient' | 'packaging' | 'supply' | 'made';
	/** Made items: the recipe that stores it, for the "Made in-house" group. */
	madeIn: string | null;
	units: ItemUnits;
	unitOptions: { id: UnitId; label: string }[];
	displayUnit: UnitId;
	centsPerBase: number;
	hasCost: boolean;
	onHandBase: number;
	/** Its stock isn't tracked, so it's never short. */
	untracked: boolean;
	archived: boolean;
	/** A variant: the parent it comes from, shown as "Egg yolk · from Egg". */
	from?: string;
	/** A variant: its parent's figures, so its cost and stock go through the parent. */
	variantOf?: VariantOf;
};

const unitOption = (u: UnitId) => ({ id: u, label: UNITS[u].label });

/**
 * A made item's producing recipe at 1 batch, up to and including the stage that stores it, for
 * the editor's linked rows and Grouped view. Null when no stage stores the item. No money.
 */
function linkPreview(db: AppDb, itemId: string): LinkPreview | null {
	const p = producingStage(db, itemId);
	const outline = p ? recipeOutline(db, p.recipeId, 1) : null;
	if (!p || !outline) return null;
	const upTo = new Set(
		db
			.select({ id: recipeStages.id })
			.from(recipeStages)
			.where(and(eq(recipeStages.recipeId, p.recipeId), lte(recipeStages.position, p.position)))
			.all()
			.map((s) => s.id)
	);
	return {
		recipeId: p.recipeId,
		recipeName: outline.recipeName,
		ingredientCount: linesUpTo(db, p.recipeId, p.position).filter((l) => l.kind === 'ingredient')
			.length,
		stages: outline.blocks.filter((b) => upTo.has(b.stageId))
	};
}

/** The recipe each made item's producing stage belongs to, by stage id. */
function recipeNamesByStage(db: AppDb): Map<string, string> {
	const rows = db
		.select({ stageId: recipeStages.id, name: recipes.name })
		.from(recipeStages)
		.innerJoin(recipes, eq(recipes.id, recipeStages.recipeId))
		.all();
	return new Map(rows.map((r) => [r.stageId, r.name]));
}

/** Ingredients' variants as picker entries; archived ones only when the recipe uses them. */
function variantItems(db: AppDb, used: Set<string>): EditorItem[] {
	const parents = new Map(
		listItems(db, { includeArchived: true })
			.filter((i) => i.kind === 'ingredient')
			.map((i) => [i.id, i])
	);
	return db
		.select()
		.from(itemVariants)
		.all()
		.flatMap((v): EditorItem[] => {
			const p = parents.get(v.itemId);
			const id = `${VARIANT_ID}${v.id}`;
			const archived = v.archivedAt !== null || !!p?.archived;
			if (!p || (archived && !used.has(id))) return [];
			const units = variantUnits(v);
			const unit = v.unit as UnitId;
			const parentCents = p.noCost ? 0 : p.avgCostCentsPerBase;
			const hasCost = p.noCost || parentCents > 0;
			return [
				{
					id,
					name: v.name,
					kind: 'ingredient',
					madeIn: null,
					units,
					unitOptions: [unit, ...unitsFor(units).filter((u) => u !== unit)].map(unitOption),
					displayUnit: unit,
					centsPerBase: v.yieldBase > 0 ? parentCents / v.yieldBase : 0,
					hasCost,
					onHandBase: p.onHandBase * v.yieldBase,
					untracked: p.untracked,
					archived,
					from: p.name,
					variantOf: {
						dimension: v.dimension,
						parentId: p.id,
						parentName: p.name,
						yieldBase: v.yieldBase,
						countParent: p.dimension === 'count',
						needsYield: v.needsYield,
						units: {
							dimension: p.dimension,
							gramsPerMl: p.gramsPerMl,
							gramsPerEach: p.gramsPerEach,
							basePerBatch: p.basePerBatch
						},
						displayUnit: p.displayUnit,
						centsPerBase: parentCents,
						hasCost,
						onHandBase: p.onHandBase,
						untracked: p.untracked
					}
				}
			];
		});
}

/**
 * What the recipe editor needs. Archived items are offered only when the recipe
 * already uses them. Made items are offered with the recipe that stores them, except those
 * that would make this recipe use itself.
 */
export function editorData(db: AppDb, draft?: RecipeDraft, recipeId?: string) {
	const used = new Set((draft?.lines ?? []).flatMap((l) => (l.kind === 'extra' ? [] : [l.itemId])));
	const producers = recipeNamesByStage(db);
	const items: EditorItem[] = listItems(db, { includeArchived: true })
		.filter((i) => !i.archived || used.has(i.id))
		.filter((i) => i.kind !== 'made' || !recipeId || !wouldLoop(db, recipeId, i.id))
		.map((i): EditorItem => {
			const units: ItemUnits = {
				dimension: i.dimension,
				gramsPerMl: i.gramsPerMl,
				gramsPerEach: i.gramsPerEach,
				basePerBatch: i.basePerBatch
			};
			const cost =
				i.kind === 'made'
					? madeItemCost(db, i.id)
					: i.noCost
						? { centsPerBase: 0, incomplete: false }
						: { centsPerBase: i.avgCostCentsPerBase, incomplete: !(i.avgCostCentsPerBase > 0) };
			const centsPerBase = cost.centsPerBase;
			return {
				id: i.id,
				name: i.name,
				kind: i.kind,
				madeIn: i.producingStageId ? (producers.get(i.producingStageId) ?? null) : null,
				units,
				// The item's own unit first, so a new line defaults to it.
				unitOptions: [i.displayUnit, ...unitsFor(units).filter((u) => u !== i.displayUnit)].map(
					unitOption
				),
				displayUnit: i.displayUnit,
				centsPerBase,
				hasCost: centsPerBase > 0 || !cost.incomplete,
				onHandBase: i.onHandBase,
				untracked: i.untracked,
				archived: i.archived
			};
		});
	items.push(...variantItems(db, used));
	// Each made item from another recipe: that recipe up to the stage that stores it.
	const links: Record<string, LinkPreview> = {};
	for (const i of items) {
		if (i.kind !== 'made') continue;
		const preview = linkPreview(db, i.id);
		if (preview) links[i.id] = preview;
	}
	const categories = listRecipeCategories(db, { includeArchived: true })
		.filter((c) => !c.archived || c.id === draft?.categoryId)
		.map((c) => ({ id: c.id, label: c.archived ? `${c.name} (archived)` : c.name }));
	return {
		items,
		categories,
		stages: (draft ?? newRecipeDraft()).stages.map((s) => ({ key: s.key, name: s.name })),
		allUnits: (Object.keys(UNITS) as UnitId[]).map(unitOption),
		links,
		currency: getSettings(db)?.currency ?? 'USD'
	};
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const isPer = (v: unknown) => v === 'batch' || v === 'item';
const isBuyAs = (v: unknown) => v === undefined || v === 'count' || v === 'mass' || v === 'volume';
const isNewItem = (v: unknown) =>
	v === undefined ||
	(isObj(v) && isStr(v.name) && isBuyAs(v.buyAs) && (v.grams === undefined || isStr(v.grams)));
const isUnitKind = (v: unknown) => v === 'batch' || v === 'count' || v === 'mass' || v === 'volume';

function isLine(v: unknown): boolean {
	if (!isObj(v) || !isStr(v.key) || !isStr(v.stage)) return false;
	if (v.kind === 'extra') return isStr(v.description) && isStr(v.cost) && isPer(v.per);
	if (v.kind !== 'ingredient') return false;
	if (!isStr(v.itemId) || !isNewItem(v.newItem) || !isStr(v.amount) || !isStr(v.unit)) return false;
	return v.container === null || isStr(v.container);
}

function isStage(v: unknown): boolean {
	return (
		isObj(v) &&
		isStr(v.key) &&
		isStr(v.name) &&
		typeof v.stores === 'boolean' &&
		typeof v.kit === 'boolean' &&
		isUnitKind(v.unit) &&
		isStr(v.countLabel) &&
		isStr(v.amountPerBatch) &&
		isStr(v.amountUnit) &&
		isStr(v.outputName)
	);
}

/** The editor's hidden field as a draft, or null when it is not one. */
export function parseDraft(json: string): RecipeDraft | null {
	let v: unknown;
	try {
		v = JSON.parse(json);
	} catch {
		return null;
	}
	if (!isObj(v)) return null;
	const ok =
		isStr(v.name) &&
		isStr(v.yieldCount) &&
		isStr(v.notes) &&
		Array.isArray(v.stages) &&
		v.stages.every(isStage) &&
		Array.isArray(v.containers) &&
		v.containers.every((c) => isObj(c) && isStr(c.key) && isStr(c.name) && isStr(c.stage)) &&
		Array.isArray(v.lines) &&
		v.lines.every(isLine) &&
		Array.isArray(v.steps) &&
		v.steps.every((s) => isObj(s) && isStr(s.key) && isStr(s.stage) && isStr(s.text));
	return ok ? (v as RecipeDraft) : null;
}

/** The editor's save: redirects to the recipe, or fails with the field errors and the draft. */
export async function saveFromForm(db: AppDb, request: Request, id?: string) {
	const data = await request.formData();
	const raw = data.get('recipeJson');
	const recipeJson = typeof raw === 'string' ? raw : '';
	const draft = parseDraft(recipeJson);
	if (!draft)
		return fail(400, {
			fields: { form: 'Something went wrong with the recipe - try again' } as Record<
				string,
				string
			>,
			recipeJson
		});
	let saved: string;
	try {
		saved = saveRecipe(db, draft, id);
	} catch (e) {
		if (e instanceof ValidationError) return fail(400, { fields: e.fields, recipeJson });
		throw e;
	}
	redirect(303, `/recipes/${saved}?saved=1`);
}
