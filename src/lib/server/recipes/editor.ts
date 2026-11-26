import { fail, redirect } from '@sveltejs/kit';
import type { AppDb } from '../db';
import { ValidationError } from '../errors';
import { eq } from 'drizzle-orm';
import { recipeStages, recipes } from '../db/schema';
import { listItems } from '../inventory/items';
import { listProducts } from '../products/products';
import { getSettings } from '../settings';
import { madeItemCost, wouldLoop } from './links';
import { saveRecipe } from './recipes';
import { newRecipeDraft, type RecipeDraft } from '../../recipe-draft';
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
	archived: boolean;
};

const unitOption = (u: UnitId) => ({ id: u, label: UNITS[u].label });

/** The recipe each made item's producing stage belongs to, by stage id. */
function recipeNamesByStage(db: AppDb): Map<string, string> {
	const rows = db
		.select({ stageId: recipeStages.id, name: recipes.name })
		.from(recipeStages)
		.innerJoin(recipes, eq(recipes.id, recipeStages.recipeId))
		.all();
	return new Map(rows.map((r) => [r.stageId, r.name]));
}

/**
 * What the recipe editor needs. Archived items and products are offered only when the recipe
 * already uses them. Made items are offered with the recipe that stores them, except those
 * that would make this recipe use itself.
 */
export function editorData(db: AppDb, draft?: RecipeDraft, recipeId?: string) {
	const used = new Set((draft?.lines ?? []).flatMap((l) => (l.kind === 'extra' ? [] : [l.itemId])));
	const producers = recipeNamesByStage(db);
	const items: EditorItem[] = listItems(db, { includeArchived: true })
		.filter((i) => !i.archived || used.has(i.id))
		.filter((i) => i.kind !== 'made' || !recipeId || !wouldLoop(db, recipeId, i.id))
		.map((i) => {
			const units: ItemUnits = {
				dimension: i.dimension,
				gramsPerMl: i.gramsPerMl,
				gramsPerEach: i.gramsPerEach,
				basePerBatch: i.basePerBatch
			};
			const cost = i.kind === 'made' ? madeItemCost(db, i.id) : null;
			const centsPerBase = cost ? cost.centsPerBase : i.avgCostCentsPerBase;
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
				hasCost: centsPerBase > 0,
				onHandBase: i.onHandBase,
				archived: i.archived
			};
		});
	// Product margins move to products in a later task; the editor still shows a picker.
	const products = listProducts(db)
		.filter((p) => !p.archived)
		.map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents }));
	return {
		items,
		stages: (draft ?? newRecipeDraft()).stages.map((s) => ({ key: s.key, name: s.name })),
		allUnits: (Object.keys(UNITS) as UnitId[]).map(unitOption),
		products,
		currency: getSettings(db)?.currency ?? 'USD'
	};
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const isPer = (v: unknown) => v === 'batch' || v === 'item';
const isNewItem = (v: unknown) => v === undefined || (isObj(v) && isStr(v.name));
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
