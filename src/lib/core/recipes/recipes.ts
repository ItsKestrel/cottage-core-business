import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	itemVariants,
	items,
	lots,
	makeSessions,
	recipeCategories,
	recipeContainers,
	recipeLines,
	recipeSteps,
	recipeStages,
	recipes
} from '../db/schema';
import { ValidationError } from '../errors';
import {
	RECIPE_CATEGORY_NAME_ERROR,
	addRecipeCategory,
	findRecipeCategoryByName,
	restoreRecipeCategory
} from './categories';
import { ARCHIVED_NAME, createItem, nameKey } from '../inventory/items';
import { parseAmount } from '../../amount';
import { parseMoney } from '../../money';
import type { RecipeDraft, RecipeLineDraft, StageDraft, StageUnit } from '../../recipe-draft';
import { defaultOutputName } from '../../recipe-stages';
import { variantNeed, variantUnits } from '../../variants';
import {
	qtyBaseOf,
	recipeWarnings,
	type RecipeCost,
	type RecipeWarning,
	type WarningLine
} from '../../recipe-cost';
import {
	UNITS,
	UnitConversionError,
	densityFromCupGrams,
	formatQty,
	toBase,
	type Dimension,
	type ItemUnits,
	type UnitId
} from '../../units';
import { producingStage, rollUp, wouldLoop } from './links';
import { mapSeq } from '../async';
import { clock, newId, reuseId } from '../action-scope';

export type StageDetail = {
	id: string;
	position: number;
	name: string;
	stores: boolean;
	kit: boolean;
	/** The last stage: its output is the recipe's finished item. */
	finished: boolean;
	unitKind: StageUnit | null;
	countLabel: string | null;
	/** Mass and volume stages: base units one batch makes. */
	amountPerBatch: number | null;
	/** Mass and volume stages: the unit the amount per batch is shown in. */
	amountUnit: UnitId | null;
	/** Base units of the stored item in one batch: 1 for batches, the yield for items. */
	basePerBatch: number | null;
	outputItem: { id: string; name: string } | null;
	/** Open lots of the stored item. */
	openLots: number;
};

export type RecipeDetailLine =
	| {
			kind: 'ingredient';
			stageId: string;
			itemId: string;
			itemName: string;
			itemArchived: boolean;
			qty: number;
			qtyBase: number | null;
			unit: UnitId;
			onHandBase: number;
			warning: string | null;
			amountText: string;
			containerId: string | null;
			per: 'batch' | 'item';
			centsPerBase: number;
			hasCost: boolean;
			units: ItemUnits;
			/** A made item stored by a recipe stage: that recipe, linked live. */
			link: { recipeId: string; recipeName: string; stageId: string } | null;
			/** A line on a variant: itemName, units and qty are the variant's, itemId its parent's. */
			variant: { id: string; parentName: string } | null;
	  }
	| {
			kind: 'extra';
			stageId: string;
			description: string;
			costCents: number;
			per: 'batch' | 'item';
	  };

export type RecipeDetail = {
	id: string;
	name: string;
	yieldCount: number;
	notes: string;
	photo: string | null;
	archived: boolean;
	category: { id: string; name: string; archived: boolean } | null;
	stages: StageDetail[];
	containers: { id: string; number: number; name: string; stageId: string }[];
	lines: RecipeDetailLine[];
	steps: { stageId: string; text: string }[];
	cost: RecipeCost;
	warnings: RecipeWarning[];
};

export const NAME_TAKEN = 'An item already has this name';
export const LOOP = 'This would make the recipe use itself';

const STAGE_UNITS: StageUnit[] = ['batch', 'count', 'mass', 'volume'];
export const DEFAULT_AMOUNT_UNIT: Record<'mass' | 'volume', UnitId> = { mass: 'g', volume: 'ml' };

const clean = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');

/** Re-keys a service's field errors onto one form field, keeping the message. */
async function rekey<T>(field: string, fn: () => T | Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		throw new ValidationError({ [field]: Object.values(e.fields)[0] ?? e.message });
	}
}

/** A stage's stored item's units: its dimension, display unit and base per batch. */
function outputUnits(
	unit: StageUnit,
	yieldCount: number,
	amountBase: number | null,
	amountUnit: UnitId | null
): { dimension: Dimension; displayUnit: UnitId; basePerBatch: number | null } {
	if (unit === 'batch') return { dimension: 'batch', displayUnit: 'batch', basePerBatch: 1 };
	if (unit === 'count')
		return { dimension: 'count', displayUnit: 'each', basePerBatch: yieldCount };
	return {
		dimension: unit,
		displayUnit: amountUnit ?? DEFAULT_AMOUNT_UNIT[unit],
		basePerBatch: amountBase
	};
}

type PlannedStage = {
	key: string;
	/** The saved stage this updates, or null for a new one. */
	existingId: string | null;
	name: string;
	stores: boolean;
	kit: boolean;
	unit: StageUnit;
	countLabel: string | null;
	amountBase: number | null;
	amountUnit: UnitId | null;
	/** Storing stages: the stored item's name. */
	outputName: string | null;
};

type PlannedLine =
	| {
			kind: 'ingredient';
			stage: string;
			itemId: string | null;
			newItem: {
				name: string;
				unit: UnitId;
				dimension: BuyAs;
				gramsPerMl: number | null;
				gramsPerEach: number | null;
			} | null;
			/** A line on a variant: `itemId` is then its parent. */
			variantId: string | null;
			qty: number;
			unit: UnitId;
			containerKey: string | null;
			at: number;
	  }
	| { kind: 'extra'; stage: string; description: string; costCents: number; per: 'batch' | 'item' };

export type BuyAs = 'count' | 'mass' | 'volume';

/** The editor's id for a variant: `variant:<id>`. */
export const VARIANT_ID = 'variant:';
const DIMENSION_WORD = { mass: 'weight', volume: 'volume', count: 'count' } as const;

/**
 * The weight factor a new item gets from "how do you buy it?". `grams` is what one recipe
 * unit weighs (per cup when a mass unit is bought by volume, per each when bought by count).
 * Null when the pair needs no factor, or no weight was given.
 */
export function newItemFactor(
	unit: UnitId,
	buyAs: BuyAs,
	grams: number | null
): { gramsPerMl: number | null; gramsPerEach: number | null } {
	const none = { gramsPerMl: null, gramsPerEach: null };
	if (grams === null || !(grams > 0)) return none;
	const d = UNITS[unit].dimension;
	if (d === 'volume' && buyAs === 'mass')
		return { gramsPerMl: grams / UNITS[unit].toBase, gramsPerEach: null };
	if (d === 'mass' && buyAs === 'volume')
		return { gramsPerMl: densityFromCupGrams(grams), gramsPerEach: null };
	if (d === 'count' && buyAs === 'mass')
		return { gramsPerMl: null, gramsPerEach: grams / UNITS[unit].toBase };
	if (d === 'mass' && buyAs === 'count') return { gramsPerMl: null, gramsPerEach: grams };
	return none;
}

function lineIsEmpty(line: RecipeLineDraft): boolean {
	if (line.kind === 'extra') return !clean(line.description) && !clean(line.cost);
	const hasItem = line.newItem ? !!clean(line.newItem.name) : !!line.itemId;
	return !hasItem && !clean(line.amount);
}

async function planStages(
	db: CoreDb,
	draft: RecipeDraft,
	recipeName: string | null,
	id: string | undefined,
	errors: Record<string, string>
): Promise<PlannedStage[]> {
	const saved = new Set(
		id
			? (
					await db
						.select({ id: recipeStages.id })
						.from(recipeStages)
						.where(eq(recipeStages.recipeId, id))
						.all()
				).map((s) => s.id)
			: []
	);
	const stages = Array.isArray(draft.stages) ? draft.stages : [];
	if (!stages.length) errors.stages = 'Add a stage';
	return stages.map((s: StageDraft, i): PlannedStage => {
		const key = (field: string) => `stages.${i}.${field}`;
		const finished = i === stages.length - 1;
		const name = clean(s.name);
		if (!name) errors[key('name')] = 'Name each stage';
		else if (name.length > 80) errors[key('name')] = 'Name must be 1 to 80 characters';
		// The Finished stage always stores: it is what packaging uses.
		const stores = finished || !!s.stores;
		const unit = STAGE_UNITS.includes(s.unit) ? s.unit : null;
		if (!unit) errors[key('unit')] = 'Choose a unit';

		let amountBase: number | null = null;
		let amountUnit: UnitId | null = null;
		if (unit === 'mass' || unit === 'volume') {
			const u = s.amountUnit as UnitId;
			if (Object.hasOwn(UNITS, s.amountUnit) && UNITS[u].dimension === unit) amountUnit = u;
			const text = clean(s.amountPerBatch);
			if (text) {
				const n = parseAmount(text);
				if (n === null) errors[key('amountPerBatch')] = 'Enter an amount like 2, 1.5 or 1 1/2';
				else if (!(n > 0)) errors[key('amountPerBatch')] = 'Amount must be greater than 0';
				else if (!amountUnit) errors[key('amountUnit')] = 'Choose a unit';
				else amountBase = n * UNITS[amountUnit].toBase;
			}
		}

		let outputName: string | null = null;
		if (stores && name && recipeName) {
			outputName = clean(s.outputName) || defaultOutputName(recipeName, name, finished);
			if (outputName.length > 80) errors[key('outputName')] = 'Name must be 1 to 80 characters';
		}
		return {
			key: s.key,
			existingId: saved.has(s.key) ? s.key : null,
			name,
			stores,
			kit: !!s.kit,
			unit: unit ?? 'batch',
			countLabel: unit === 'count' ? clean(s.countLabel) || null : null,
			amountBase,
			amountUnit,
			outputName
		};
	});
}

/**
 * Which item each storing stage stores, by its output name: an item of that name if it is a
 * made item no other recipe stores, else the stage's current item renamed, else a new item.
 * Returns stage key -> item id, or null for "create it".
 */
async function planOutputs(
	db: CoreDb,
	stages: PlannedStage[],
	id: string | undefined,
	errors: Record<string, string>
): Promise<Map<string, string | null>> {
	const out = new Map<string, string | null>();
	const current = new Map(
		(id
			? await db
					.select({ id: recipeStages.id, itemId: recipeStages.outputItemId })
					.from(recipeStages)
					.where(eq(recipeStages.recipeId, id))
					.all()
			: []
		).map((s) => [s.id, s.itemId])
	);
	const claimed = new Map<string, number>(); // name key -> stage index
	for (const [i, s] of stages.entries()) {
		if (!s.outputName) continue;
		const field = `stages.${i}.outputName`;
		const k = nameKey(s.outputName);
		if (claimed.has(k)) {
			errors[field] = NAME_TAKEN;
			continue;
		}
		claimed.set(k, i);
		const named = await db.select().from(items).where(eq(items.nameKey, k)).get();
		if (named) {
			const owner = await producingStage(db, named.id);
			if (named.kind !== 'made' || (owner && owner.recipeId !== id)) errors[field] = NAME_TAKEN;
			else {
				out.set(s.key, named.id);
				reuseId('item', k, named.id);
			}
			continue;
		}
		out.set(s.key, null);
	}
	// A stage's current item is renamed when no stage claims it by its own name.
	const claimedIds = new Set([...out.values()].filter((v): v is string => !!v));
	for (const s of stages) {
		if (out.get(s.key) !== null || !s.existingId) continue;
		const itemId = current.get(s.existingId);
		if (itemId && !claimedIds.has(itemId)) {
			out.set(s.key, itemId);
			claimedIds.add(itemId);
		}
	}
	return out;
}

export async function saveRecipe(db: CoreDb, draft: RecipeDraft, id?: string): Promise<string> {
	const errors: Record<string, string> = {};

	if (id && !(await db.select({ id: recipes.id }).from(recipes).where(eq(recipes.id, id)).get()))
		throw new ValidationError({ name: 'Recipe not found' });

	const name = clean(draft.name);
	if (name.length < 1 || name.length > 80) errors.name = 'Enter a name';
	else {
		const dupe = await db
			.select({ id: recipes.id, archivedAt: recipes.archivedAt })
			.from(recipes)
			.where(eq(recipes.nameKey, nameKey(name)))
			.get();
		if (dupe && dupe.id !== id)
			errors.name =
				dupe.archivedAt !== null
					? 'An archived recipe has this name - restore it from Archived'
					: 'A recipe already has this name';
	}

	const yieldText = clean(draft.yieldCount);
	const yieldCount = /^\d+$/.test(yieldText) ? Number(yieldText) : NaN;
	if (!(yieldCount >= 1 && yieldCount <= 10000))
		errors.yieldCount = 'Yield must be a whole number from 1 to 10000';

	// A missing categoryId (an old draft) is unchanged on edit and none on new.
	const current = id
		? ((await db.select({ c: recipes.categoryId }).from(recipes).where(eq(recipes.id, id)).get())
				?.c ?? null)
		: null;
	const wanted = typeof draft.categoryId === 'string' ? draft.categoryId : (current ?? '');
	const newCategory = clean(draft.newCategory);
	let categoryId: string | null = null;
	let categoryToCreate: string | null = null;
	let categoryToRestore: string | null = null;
	if (newCategory) {
		if (newCategory.length > 40) errors.category = RECIPE_CATEGORY_NAME_ERROR;
		else {
			const found = await findRecipeCategoryByName(db, newCategory);
			if (!found) categoryToCreate = newCategory;
			else {
				categoryId = found.id;
				reuseId('recipe-category', nameKey(newCategory), found.id);
				// A typed name that matches an archived category brings it back.
				if (found.archived) categoryToRestore = found.id;
			}
		}
	} else if (wanted !== '') {
		const row = await db
			.select()
			.from(recipeCategories)
			.where(eq(recipeCategories.id, wanted))
			.get();
		if (row && (row.archivedAt === null || wanted === current)) categoryId = row.id;
		else errors.category = 'Choose a category';
	}

	// Output names come from the recipe name, so they're checked only once it is valid.
	const stages = await planStages(db, draft, errors.name ? null : name, id, errors);
	const outputs = await planOutputs(db, stages, id, errors);
	const ownItems = new Set([...outputs.values()].filter((v): v is string => !!v));
	const stageKeys = new Set(stages.map((s) => s.key));

	const containerStage = new Map<string, string>();
	const containerNames: string[] = [];
	draft.containers.forEach((c, i) => {
		const n = clean(c.name);
		if (!n) errors[`containers.${i}.name`] = 'Name each container';
		if (!stageKeys.has(c.stage)) errors[`containers.${i}.stage`] = 'Choose a stage';
		containerNames.push(n);
		containerStage.set(c.key, c.stage);
	});

	const isLoop = async (itemId: string) =>
		ownItems.has(itemId) || (await wouldLoop(db, id ?? '', itemId, ownItems));

	const planned: PlannedLine[] = [];
	const newNames = new Set<string>();
	for (const [i, line] of draft.lines.entries()) {
		if (lineIsEmpty(line)) continue;
		const key = (field: string) => `lines.${i}.${field}`;
		let stage = line.stage;
		if (line.kind === 'ingredient' && line.container != null && containerStage.has(line.container))
			stage = containerStage.get(line.container)!;
		if (!stageKeys.has(stage)) errors[key('stage')] = 'Choose a stage';

		if (line.kind === 'extra') {
			const description = clean(line.description);
			if (!description) errors[key('description')] = 'Enter a description';
			let costCents = 0;
			try {
				const parsed = parseMoney(line.cost ?? '');
				if (parsed === null) errors[key('cost')] = 'Cost must be 0 or more';
				else costCents = parsed;
			} catch (e) {
				if (!(e instanceof RangeError)) throw e;
				errors[key('cost')] = 'Cost must be 0 or more';
			}
			if (description && !errors[key('cost')])
				planned.push({
					kind: 'extra',
					stage,
					description,
					costCents,
					per: line.per === 'item' ? 'item' : 'batch'
				});
			continue;
		}

		const unitOk = Object.hasOwn(UNITS, line.unit);
		if (!unitOk) errors[key('unit')] = 'Choose a unit';
		const parsedQty = parseAmount(clean(line.amount));
		const qty = parsedQty ?? NaN;
		if (parsedQty === null) errors[key('amount')] = 'Enter an amount like 2, 1.5 or 1 1/2';
		else if (!(qty > 0)) errors[key('amount')] = 'Amount must be greater than 0';

		// An ingredient line may use a made item: that links the recipe that stores it.
		const allowed = ['ingredient', 'made'];
		let itemId: string | null = null;
		let newItem: Extract<PlannedLine, { kind: 'ingredient' }>['newItem'] = null;
		let variantId: string | null = null;
		if (line.newItem) {
			const n = clean(line.newItem.name);
			const k = nameKey(n);
			if (!n) errors[key('item')] = 'Enter a name for the new item';
			else if (n.length > 80) errors[key('item')] = 'Name must be 1 to 80 characters';
			else {
				const existing = await db.select().from(items).where(eq(items.nameKey, k)).get();
				if (existing) {
					if (existing.archivedAt !== null) errors[key('item')] = ARCHIVED_NAME;
					else if (!allowed.includes(existing.kind)) errors[key('item')] = 'Choose an item';
					else {
						itemId = existing.id;
						reuseId('item', k, existing.id);
					}
				} else {
					newNames.add(k);
					const recipeDim = unitOk ? UNITS[line.unit as UnitId].dimension : null;
					const asked = line.newItem.buyAs;
					const buyAs: BuyAs | null =
						asked === 'count' || asked === 'mass' || asked === 'volume'
							? asked
							: recipeDim === 'count' || recipeDim === 'mass' || recipeDim === 'volume'
								? recipeDim
								: null;
					let factor = { gramsPerMl: null as number | null, gramsPerEach: null as number | null };
					const gramsText = clean(line.newItem.grams ?? '');
					// A weight is asked only across weight and not-weight, as the editor asks it.
					const weighs = !!buyAs && (recipeDim === 'mass') !== (buyAs === 'mass');
					if (unitOk && weighs && gramsText) {
						const g = parseAmount(gramsText);
						if (g === null || !(g > 0)) errors[key('grams')] = 'Must be greater than 0';
						else factor = newItemFactor(line.unit as UnitId, buyAs, g);
					}
					// A unit that is not a real one is reported on the unit field instead.
					if (unitOk && !buyAs)
						errors[key('unit')] = 'Pick a weight, volume or count unit for a new item';
					if (buyAs) newItem = { name: n, unit: line.unit as UnitId, dimension: buyAs, ...factor };
				}
			}
		} else if (line.itemId?.startsWith(VARIANT_ID)) {
			// A variant (Egg yolk) is stored on its parent, with its own amount and unit.
			const v = await db
				.select()
				.from(itemVariants)
				.where(eq(itemVariants.id, line.itemId.slice(VARIANT_ID.length)))
				.get();
			const parent = v
				? await db.select().from(items).where(eq(items.id, v.itemId)).get()
				: undefined;
			if (!v || parent?.kind !== 'ingredient') errors[key('item')] = 'Choose an item';
			else {
				itemId = parent.id;
				variantId = v.id;
				if (unitOk && UNITS[line.unit as UnitId].dimension !== v.dimension)
					errors[key('unit')] = `Pick a ${DIMENSION_WORD[v.dimension]} unit for ${v.name}`;
			}
		} else {
			const item = line.itemId
				? await db.select().from(items).where(eq(items.id, line.itemId)).get()
				: undefined;
			if (!item || !allowed.includes(item.kind)) errors[key('item')] = 'Choose an item';
			else itemId = item.id;
		}
		if (itemId && (await isLoop(itemId))) errors[key('item')] = LOOP;

		let containerKey: string | null = null;
		if (line.container !== null && line.container !== undefined) {
			if (!containerStage.has(line.container)) errors[key('container')] = 'Choose a container';
			else containerKey = line.container;
		}

		if (
			!unitOk ||
			!(qty > 0) ||
			errors[key('item')] ||
			errors[key('unit')] ||
			errors[key('container')]
		)
			continue;
		planned.push({
			kind: 'ingredient',
			stage,
			itemId,
			newItem,
			variantId,
			qty,
			unit: line.unit as UnitId,
			containerKey,
			at: i
		});
	}

	const steps: { stage: string; text: string }[] = [];
	(draft.steps ?? []).forEach((s, i) => {
		const text = typeof s.text === 'string' ? s.text.trim() : '';
		if (!text) return;
		if (!stageKeys.has(s.stage)) errors[`steps.${i}.stage`] = 'Choose a stage';
		steps.push({ stage: s.stage, text });
	});

	if (Object.keys(errors).length) throw new ValidationError(errors);

	const now = clock();

	return await withTransaction(db, async (t) => {
		// A repeated new name is created once, by the first line that uses it.
		const created = new Map<string, string>();
		const resolved = await mapSeq(planned, async (p) => {
			if (p.kind === 'extra' || !p.newItem) return p;
			const k = nameKey(p.newItem.name);
			let itemId = created.get(k);
			if (!itemId) {
				const { name: itemName, unit, dimension, gramsPerMl, gramsPerEach } = p.newItem;
				// Bought the way the recipe measures it: keep the recipe's own unit.
				const displayUnit: UnitId =
					UNITS[unit].dimension === dimension
						? dimension === 'count'
							? 'each'
							: unit
						: dimension === 'mass'
							? 'g'
							: dimension === 'volume'
								? 'ml'
								: 'each';
				itemId = (
					await rekey(
						`lines.${p.at}.item`,
						async () =>
							await createItem(t, {
								name: itemName,
								kind: 'ingredient',
								dimension,
								displayUnit,
								gramsPerMl,
								gramsPerEach,
								category: null
							})
					)
				).id;
				created.set(k, itemId);
			}
			return { ...p, itemId };
		});

		const recipeId = id ?? newId('recipe');
		if (categoryToRestore) await restoreRecipeCategory(t, categoryToRestore);
		if (categoryToCreate)
			categoryId = (
				await rekey('category', async () => await addRecipeCategory(t, categoryToCreate!))
			).id;
		const values = {
			categoryId,
			name,
			nameKey: nameKey(name),
			yieldCount,
			notes: draft.notes ?? '',
			updatedAt: now
		};
		if (id) {
			await t.update(recipes).set(values).where(eq(recipes.id, id)).run();
			await t.delete(recipeLines).where(eq(recipeLines.recipeId, id)).run();
			await t.delete(recipeContainers).where(eq(recipeContainers.recipeId, id)).run();
			await t.delete(recipeSteps).where(eq(recipeSteps.recipeId, id)).run();
			// Outputs are re-linked below; clearing first lets two stages swap items.
			await t
				.update(recipeStages)
				.set({ outputItemId: null })
				.where(eq(recipeStages.recipeId, id))
				.run();
			const keep = stages.flatMap((s) => (s.existingId ? [s.existingId] : []));
			const gone = (
				await t
					.select({ id: recipeStages.id })
					.from(recipeStages)
					.where(eq(recipeStages.recipeId, id))
					.all()
			)
				.filter((s) => !keep.includes(s.id))
				.map((s) => s.id);
			if (gone.length) await t.delete(recipeStages).where(inArray(recipeStages.id, gone)).run();
		} else {
			await t
				.insert(recipes)
				.values({ id: recipeId, ...values, createdAt: now })
				.run();
		}

		const stageIds = new Map<string, string>();
		for (const [i, s] of stages.entries()) {
			const outputItemId = s.stores
				? await saveOutput(t, s, outputs.get(s.key) ?? null, yieldCount, i)
				: null;
			const row = {
				position: i,
				name: s.name,
				stores: s.stores,
				kit: s.stores && s.kit,
				unitKind: s.unit,
				countLabel: s.countLabel,
				amountPerBatch: s.unit === 'mass' || s.unit === 'volume' ? s.amountBase : null,
				outputItemId
			};
			if (s.existingId) {
				await t.update(recipeStages).set(row).where(eq(recipeStages.id, s.existingId)).run();
				stageIds.set(s.key, s.existingId);
			} else {
				const sid = newId('recipe-stage', String(i));
				await t
					.insert(recipeStages)
					.values({ id: sid, recipeId, ...row })
					.run();
				stageIds.set(s.key, sid);
			}
		}

		const containerIds = new Map<string, string>();
		for (const [i, c] of draft.containers.entries()) {
			const cid = newId('recipe-container');
			containerIds.set(c.key, cid);
			await t
				.insert(recipeContainers)
				.values({
					id: cid,
					recipeId,
					stageId: stageIds.get(c.stage)!,
					number: i + 1,
					name: containerNames[i]
				})
				.run();
		}
		for (const [position, p] of resolved.entries()) {
			const base = {
				id: newId('recipe-line'),
				recipeId,
				stageId: stageIds.get(p.stage)!,
				position,
				kind: p.kind
			};
			if (p.kind === 'extra')
				await t
					.insert(recipeLines)
					.values({ ...base, description: p.description, costCents: p.costCents, per: p.per })
					.run();
			else
				await t
					.insert(recipeLines)
					.values({
						...base,
						itemId: p.itemId,
						variantId: p.variantId,
						qty: p.qty,
						unit: p.unit,
						containerId: p.containerKey ? (containerIds.get(p.containerKey) ?? null) : null,
						per: null
					})
					.run();
		}
		for (const [position, s] of steps.entries())
			await t
				.insert(recipeSteps)
				.values({
					id: newId('recipe-step'),
					recipeId,
					stageId: stageIds.get(s.stage)!,
					position,
					text: s.text
				})
				.run();
		return recipeId;
	});
}

const openLotsWhere = (itemId: string) =>
	and(eq(lots.itemId, itemId), eq(lots.status, 'open'), isNull(lots.voidedAt));

async function openLotCount(db: CoreDb, itemId: string): Promise<number> {
	return (
		(
			await db
				.select({ n: sql<number>`count(*)` })
				.from(lots)
				.where(openLotsWhere(itemId))
				.get()
		)?.n ?? 0
	);
}

/**
 * Creates or updates a storing stage's made item. An item with open lots keeps its dimension
 * and base per batch, so those lots still read right; the recipe warns about them instead.
 */
async function saveOutput(
	db: CoreDb,
	s: PlannedStage,
	itemId: string | null,
	yieldCount: number,
	i: number
): Promise<string> {
	const u = outputUnits(s.unit, yieldCount, s.amountBase, s.amountUnit);
	const name = s.outputName!;
	if (!itemId)
		return (
			await rekey(
				`stages.${i}.outputName`,
				async () =>
					await createItem(db, {
						name,
						kind: 'made',
						dimension: u.dimension,
						displayUnit: u.displayUnit,
						basePerBatch: u.basePerBatch,
						countLabel: s.countLabel
					})
			)
		).id;
	const item = (await db.select().from(items).where(eq(items.id, itemId)).get())!;
	const keepSetup = item.dimension !== u.dimension && (await openLotCount(db, itemId)) > 0;
	await db
		.update(items)
		.set({
			name,
			nameKey: nameKey(name),
			kind: 'made',
			archivedAt: null,
			// Open lots under the old setup keep its count label too, so new lots read the same.
			...(keepSetup
				? {}
				: {
						countLabel: s.countLabel,
						dimension: u.dimension,
						displayUnit: u.displayUnit,
						basePerBatch: u.dimension === 'batch' ? 1 : u.basePerBatch
					})
		})
		.where(eq(items.id, itemId))
		.run();
	return itemId;
}

/** A variant whose parent's measure changed without a conversion. */
export const needsYieldText = (variant: string, parent: string) =>
	`${variant}: enter how much one ${parent} gives again`;

function conversionMessage(name: string, qty: number, unit: UnitId, units: ItemUnits) {
	try {
		toBase(qty, unit, units);
	} catch (e) {
		if (e instanceof UnitConversionError) return `${name}: ${e.message}`;
		throw e;
	}
	return null;
}

const lotsText = (n: number, item: string) =>
	n === 1
		? `1 lot of ${item} is still stored under the old setup`
		: `${n} lots of ${item} are still stored under the old setup`;

/** Base units of a storing stage's item in one batch, from the stage as it is now. */
export function stageBasePerBatch(s: typeof recipeStages.$inferSelect, yieldCount: number) {
	if (!s.stores || !s.unitKind) return null;
	if (s.unitKind === 'batch') return 1;
	if (s.unitKind === 'count') return yieldCount;
	return s.amountPerBatch;
}

async function detailOf(db: CoreDb, r: typeof recipes.$inferSelect): Promise<RecipeDetail> {
	const cat = r.categoryId
		? await db.select().from(recipeCategories).where(eq(recipeCategories.id, r.categoryId)).get()
		: undefined;
	const category = cat ? { id: cat.id, name: cat.name, archived: cat.archivedAt !== null } : null;
	const stageRows = await db
		.select()
		.from(recipeStages)
		.where(eq(recipeStages.recipeId, r.id))
		.orderBy(asc(recipeStages.position))
		.all();
	const warnings: RecipeWarning[] = [];
	const stages = await mapSeq(stageRows, async (s, i): Promise<StageDetail> => {
		const out = s.outputItemId
			? await db.select().from(items).where(eq(items.id, s.outputItemId)).get()
			: undefined;
		const openLots = out ? await openLotCount(db, out.id) : 0;
		if (s.stores && (s.unitKind === 'mass' || s.unitKind === 'volume') && s.amountPerBatch === null)
			warnings.push({
				kind: 'stage',
				itemId: out?.id ?? '',
				message: `${s.name}: add how much one batch makes`
			});
		if (out && openLots > 0 && s.unitKind && out.dimension !== s.unitKind)
			warnings.push({ kind: 'lots', itemId: out.id, message: lotsText(openLots, out.name) });
		let amountUnit: UnitId | null = null;
		if (s.unitKind === 'mass' || s.unitKind === 'volume') {
			const shown = out?.displayUnit as UnitId | undefined;
			amountUnit =
				shown && UNITS[shown]?.dimension === s.unitKind ? shown : DEFAULT_AMOUNT_UNIT[s.unitKind];
		}
		return {
			id: s.id,
			position: s.position,
			name: s.name,
			stores: s.stores,
			kit: s.kit,
			finished: i === stageRows.length - 1,
			unitKind: s.unitKind,
			countLabel: s.countLabel,
			amountPerBatch: s.amountPerBatch,
			amountUnit,
			basePerBatch: stageBasePerBatch(s, r.yieldCount),
			outputItem: out ? { id: out.id, name: out.name } : null,
			openLots
		};
	});

	// Items this recipe's sessions stored that no stage stores any more, still in open lots.
	const orphaned = await db
		.select({ itemId: lots.itemId, name: items.name, n: sql<number>`count(*)` })
		.from(lots)
		.innerJoin(makeSessions, eq(makeSessions.id, lots.sessionId))
		.innerJoin(items, eq(items.id, lots.itemId))
		.leftJoin(recipeStages, eq(recipeStages.outputItemId, lots.itemId))
		.where(
			and(
				eq(makeSessions.recipeId, r.id),
				eq(lots.status, 'open'),
				isNull(lots.voidedAt),
				isNull(recipeStages.id)
			)
		)
		.groupBy(lots.itemId)
		.all();
	for (const o of orphaned)
		warnings.push({ kind: 'lots', itemId: o.itemId, message: lotsText(o.n, o.name) });

	const containers = (
		await db
			.select()
			.from(recipeContainers)
			.where(eq(recipeContainers.recipeId, r.id))
			.orderBy(asc(recipeContainers.number))
			.all()
	).map((c) => ({ id: c.id, number: c.number, name: c.name, stageId: c.stageId }));
	const rows = await db
		.select()
		.from(recipeLines)
		.where(eq(recipeLines.recipeId, r.id))
		.orderBy(asc(recipeLines.position))
		.all();
	const steps = await db
		.select({ stageId: recipeSteps.stageId, text: recipeSteps.text })
		.from(recipeSteps)
		.where(eq(recipeSteps.recipeId, r.id))
		.orderBy(asc(recipeSteps.position))
		.all();

	const rolled = await rollUp(db, rows, r.yieldCount);
	const lines: RecipeDetailLine[] = [];
	const warnLines: WarningLine[] = [];
	for (const l of rolled.lines) {
		const row = l.row;
		const per = row.per === 'item' ? 'item' : 'batch';
		if (l.kind === 'extra') {
			lines.push({
				kind: 'extra',
				stageId: row.stageId,
				description: row.description ?? '',
				costCents: row.costCents ?? 0,
				per
			});
			continue;
		}
		const { item, variant: v } = l;
		const qty = row.qty ?? 0;
		const unit = row.unit as UnitId;
		const units = v ? variantUnits(v) : l.units;
		const name = v ? v.name : item.name;
		const producer = item.kind === 'made' ? await producingStage(db, item.id) : null;
		const producerName = producer
			? (
					await db
						.select({ name: recipes.name })
						.from(recipes)
						.where(eq(recipes.id, producer.recipeId))
						.get()
				)?.name
			: undefined;
		lines.push({
			kind: 'ingredient',
			stageId: row.stageId,
			itemId: item.id,
			itemName: name,
			itemArchived: item.archivedAt !== null,
			qty,
			qtyBase: l.qtyBase,
			unit,
			onHandBase: item.onHandBase,
			warning:
				v?.needsYield === true
					? needsYieldText(v.name, item.name)
					: conversionMessage(name, qty, unit, units),
			amountText: `${formatQty(qty)} ${UNITS[unit].label}`,
			containerId: row.containerId,
			per,
			centsPerBase: l.cost.centsPerBase,
			hasCost: l.cost.centsPerBase > 0 || !l.cost.incomplete,
			units,
			link:
				producer && producerName !== undefined
					? { recipeId: producer.recipeId, recipeName: producerName, stageId: producer.stageId }
					: null,
			variant: v ? { id: v.id, parentName: item.name } : null
		});
		warnLines.push({
			kind: 'ingredient',
			itemId: item.id,
			itemName: item.name,
			qty,
			// A variant's shortage reads in its parent's unit.
			unit: v ? (item.displayUnit as UnitId) : unit,
			per,
			units: l.units,
			onHandBase: item.onHandBase,
			untracked: item.untracked,
			...(v && {
				variant: {
					name: v.name,
					parentBase: variantNeed(qtyBaseOf(qty, unit, units), v),
					countParent: item.dimension === 'count'
				}
			})
		});
	}

	return {
		id: r.id,
		name: r.name,
		yieldCount: r.yieldCount,
		notes: r.notes,
		photo: r.photo,
		archived: r.archivedAt !== null,
		category,
		stages,
		containers,
		lines,
		steps,
		cost: rolled.cost,
		warnings: [...recipeWarnings(warnLines, r.yieldCount, 1), ...warnings]
	};
}

export async function getRecipe(db: CoreDb, id: string): Promise<RecipeDetail | null> {
	const r = await db.select().from(recipes).where(eq(recipes.id, id)).get();
	return r ? await detailOf(db, r) : null;
}

export async function listRecipes(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): Promise<RecipeDetail[]> {
	const rows = await db
		.select()
		.from(recipes)
		.where(opts.includeArchived ? undefined : isNull(recipes.archivedAt))
		.all();
	return (await mapSeq(rows, async (r) => await detailOf(db, r))).sort((a, b) =>
		a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en')
	);
}

export async function setRecipePhoto(db: CoreDb, id: string, photo: string | null): Promise<void> {
	await db.update(recipes).set({ photo }).where(eq(recipes.id, id)).run();
}

export async function archiveRecipe(db: CoreDb, id: string): Promise<void> {
	await db.update(recipes).set({ archivedAt: clock() }).where(eq(recipes.id, id)).run();
}

export async function restoreRecipe(db: CoreDb, id: string): Promise<void> {
	await db.update(recipes).set({ archivedAt: null }).where(eq(recipes.id, id)).run();
}

/** Typed-number text without float noise. */
const numText = (n: number) => String(Number(n.toPrecision(12)));

function stageDraftOf(r: RecipeDetail, s: StageDetail): StageDraft {
	const amountUnit = s.amountUnit ?? 'g';
	const defaultName = defaultOutputName(r.name, s.name, s.finished);
	return {
		key: s.id,
		name: s.name,
		stores: s.stores,
		kit: s.kit,
		unit: s.unitKind ?? 'batch',
		countLabel: s.countLabel ?? '',
		amountPerBatch:
			s.amountPerBatch !== null ? numText(s.amountPerBatch / UNITS[amountUnit].toBase) : '',
		amountUnit,
		outputName: s.outputItem && s.outputItem.name !== defaultName ? s.outputItem.name : ''
	};
}

export function toDraft(detail: RecipeDetail): RecipeDraft {
	const containerKey = new Map(detail.containers.map((c) => [c.id, `container-${c.number}`]));
	return {
		name: detail.name,
		yieldCount: String(detail.yieldCount),
		notes: detail.notes,
		categoryId: detail.category?.id ?? '',
		newCategory: '',
		stages: detail.stages.map((s) => stageDraftOf(detail, s)),
		containers: detail.containers.map((c) => ({
			key: containerKey.get(c.id)!,
			name: c.name,
			stage: c.stageId
		})),
		lines: detail.lines.map((l, i): RecipeLineDraft => {
			const key = `line-${i}`;
			if (l.kind === 'extra')
				return {
					key,
					kind: 'extra',
					description: l.description,
					cost: (l.costCents / 100).toFixed(2),
					per: l.per,
					stage: l.stageId
				};
			return {
				key,
				kind: 'ingredient',
				itemId: l.variant ? `${VARIANT_ID}${l.variant.id}` : l.itemId,
				amount: String(l.qty),
				unit: l.unit,
				stage: l.stageId,
				container: l.containerId ? (containerKey.get(l.containerId) ?? null) : null
			};
		}),
		steps: detail.steps.map((s, i) => ({ key: `step-${i}`, stage: s.stageId, text: s.text }))
	};
}
