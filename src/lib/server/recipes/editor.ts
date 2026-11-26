import { fail, redirect } from '@sveltejs/kit';
import type { AppDb } from '../db';
import { ValidationError } from '../errors';
import { listItems, type BoughtKind, type Item } from '../inventory/items';
import { listProducts } from '../products/products';
import { getSettings } from '../settings';
import { saveRecipe } from './recipes';
import type { RecipeDraft } from '../../recipe-draft';
import { UNITS, unitsFor, type ItemUnits, type UnitId } from '../../units';

export type EditorItem = {
	id: string;
	name: string;
	kind: 'ingredient' | 'packaging' | 'supply';
	units: ItemUnits;
	unitOptions: { id: UnitId; label: string }[];
	displayUnit: UnitId;
	centsPerBase: number;
	hasCost: boolean;
	onHandBase: number;
	archived: boolean;
};

const unitOption = (u: UnitId) => ({ id: u, label: UNITS[u].label });

/**
 * What the recipe editor needs. Archived items and products are offered only when the recipe
 * already uses them; a product another recipe makes is left out.
 */
export function editorData(db: AppDb, draft?: RecipeDraft, recipeId?: string) {
	const used = new Set((draft?.lines ?? []).flatMap((l) => (l.kind === 'extra' ? [] : [l.itemId])));
	const items: EditorItem[] = listItems(db, { includeArchived: true })
		.filter((i): i is Item & { kind: BoughtKind } => i.kind !== 'made')
		.filter((i) => !i.archived || used.has(i.id))
		.map((i) => {
			const units: ItemUnits = {
				dimension: i.dimension,
				gramsPerMl: i.gramsPerMl,
				gramsPerEach: i.gramsPerEach,
				basePerBatch: i.basePerBatch
			};
			return {
				id: i.id,
				name: i.name,
				kind: i.kind,
				units,
				// The item's own unit first, so a new line defaults to it.
				unitOptions: [i.displayUnit, ...unitsFor(units).filter((u) => u !== i.displayUnit)].map(
					unitOption
				),
				displayUnit: i.displayUnit,
				centsPerBase: i.avgCostCentsPerBase,
				hasCost: i.avgCostCentsPerBase > 0,
				onHandBase: i.onHandBase,
				archived: i.archived
			};
		});
	const products = listProducts(db, { includeArchived: true })
		.filter(
			(p) =>
				p.id === draft?.productId ||
				(!p.archived && (p.recipeId === null || p.recipeId === recipeId))
		)
		.map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents }));
	return {
		items,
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

function isLine(v: unknown): boolean {
	if (!isObj(v) || !isStr(v.key)) return false;
	if (v.kind === 'extra') return isStr(v.description) && isStr(v.cost) && isPer(v.per);
	if (v.kind !== 'ingredient' && v.kind !== 'packaging') return false;
	if (!isStr(v.itemId) || !isNewItem(v.newItem) || !isStr(v.amount) || !isStr(v.unit)) return false;
	return v.kind === 'ingredient' ? v.container === null || isStr(v.container) : isPer(v.per);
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
	const np = v.newProduct;
	const ok =
		isStr(v.name) &&
		isStr(v.yieldCount) &&
		isStr(v.productId) &&
		(np === undefined || (isObj(np) && isStr(np.name) && isStr(np.price))) &&
		isStr(v.method) &&
		isStr(v.notes) &&
		Array.isArray(v.containers) &&
		v.containers.every((c) => isObj(c) && isStr(c.key) && isStr(c.name)) &&
		Array.isArray(v.lines) &&
		v.lines.every(isLine);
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
