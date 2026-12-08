import { openDb, type AppDb } from '../../src/lib/server/db';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { createVariant } from '../../src/lib/server/inventory/variants';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import type { RecipeLineDraft } from '../../src/lib/recipe-draft';
import { ingDraft, recipeDraft } from './recipe-fixtures';

export const T0 = Date.UTC(2026, 11, 1, 12);

export type VariantKit = {
	db: AppDb;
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
export function variantKit(opts: { eggs?: number; lemons?: number } = {}): VariantKit {
	const db = openDb(':memory:');
	const count = (name: string, countLabel: string) =>
		createItem(db, {
			name,
			kind: 'ingredient',
			dimension: 'count',
			displayUnit: 'each',
			countLabel
		}).id;
	const egg = count('Egg', '');
	const lemon = count('Lemon', 'lemon');
	const stock = (itemId: string, qtyBase: number, cents: number) =>
		recordOpening(db, { itemId, qtyBase, unitCostCents: cents, occurredAt: T0, userId: null });
	stock(egg, opts.eggs ?? 12, 30);
	stock(lemon, opts.lemons ?? 6, 60);
	return {
		db,
		egg,
		lemon,
		yolk: createVariant(db, egg, { name: 'Egg yolk', unit: 'each', countLabel: 'yolk', gives: 1 })
			.id,
		white: createVariant(db, egg, { name: 'Egg white', unit: 'each', gives: 1 }).id,
		zest: createVariant(db, lemon, { name: 'Lemon zest', unit: 'tbsp', gives: 1 }).id,
		juice: createVariant(db, lemon, { name: 'Lemon juice', unit: 'tbsp', gives: 3 }).id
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
export function recipeOf(db: AppDb, lines: RecipeLineDraft[], name = 'Tart'): string {
	return saveRecipe(db, recipeDraft({ name, lines }));
}
