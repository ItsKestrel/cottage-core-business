import type { CoreDb } from '../../src/lib/core/db/types';
import { createItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { createVariant } from '../../src/lib/core/inventory/variants';
import { saveRecipe } from '../../src/lib/core/recipes/recipes';
import type { RecipeLineDraft } from '../../src/lib/recipe-draft';
import { ingDraft, recipeDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

export const T0 = Date.UTC(2026, 11, 1, 12);

export type VariantKit = {
	db: CoreDb;
	egg: string;
	yolk: string;
	white: string;
	lemon: string;
	zest: string;
	juice: string;
};

/**
 * Eggs at 30¢ each (one yolk and one white per egg) and lemons at 60¢ each (1 tbsp of zest and
 * 3 tbsp of juice per lemon), with `eggs` and `lemons` on hand.
 */
export async function variantKit(
	opts: { eggs?: number; lemons?: number; db?: CoreDb } = {}
): Promise<VariantKit> {
	const db = opts.db ?? (await openTestDb());
	const count = async (name: string, countLabel: string) =>
		(
			await createItem(db, {
				name,
				kind: 'ingredient',
				dimension: 'count',
				displayUnit: 'each',
				countLabel
			})
		).id;
	const egg = await count('Egg', '');
	const lemon = await count('Lemon', 'lemon');
	const stock = async (itemId: string, qtyBase: number, cents: number) =>
		await recordOpening(db, {
			itemId,
			qtyBase,
			unitCostCents: cents,
			occurredAt: T0,
			userId: null
		});
	await stock(egg, opts.eggs ?? 12, 30);
	await stock(lemon, opts.lemons ?? 6, 60);
	return {
		db,
		egg,
		lemon,
		yolk: (
			await createVariant(db, egg, { name: 'Egg yolk', unit: 'each', countLabel: 'yolk', gives: 1 })
		).id,
		white: (await createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 })).id,
		zest: (await createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 })).id,
		juice: (await createVariant(db, lemon, { name: 'Lemon juice', unit: 'tbsp', gives: 3 })).id
	};
}

/** An ingredient line on a variant. */
export const variantLine = (
	variantId: string,
	amount: string,
	unit: string,
	over: Partial<Extract<RecipeLineDraft, { kind: 'ingredient' }>> = {}
): RecipeLineDraft => ingDraft(`variant:${variantId}`, { amount, unit, ...over });

/** A one-stage recipe of 12 with these lines. */
export async function recipeOf(
	db: CoreDb,
	lines: RecipeLineDraft[],
	name = 'Tart'
): Promise<string> {
	return await saveRecipe(db, recipeDraft({ name, lines }));
}
