import { eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { recipeStages, recipes } from '../db/schema';
import { outlineNeeds } from '../orders/needs';
import { producingStage } from '../recipes/links';
import { recipeOutline } from '../recipes/outline';
import { stageBasePerBatch } from '../recipes/recipes';

const EPSILON = 1e-9;

/**
 * What making `shortBase` more of a made item takes: whole batches of the recipe stage that
 * stores it, and the ingredients (by item id, in base units) those batches use up to that stage.
 * Null when no recipe makes it or its stage has no amount per batch.
 */
export async function makeFor(
	db: CoreDb,
	itemId: string,
	shortBase: number
): Promise<{
	recipeId: string;
	recipeName: string;
	stagePosition: number;
	batches: number;
	needs: Map<string, number>;
} | null> {
	const p = await producingStage(db, itemId);
	if (!p) return null;
	const recipe = await db.select().from(recipes).where(eq(recipes.id, p.recipeId)).get();
	const stage = await db.select().from(recipeStages).where(eq(recipeStages.id, p.stageId)).get();
	if (!recipe || !stage) return null;
	const perBatch = stageBasePerBatch(stage, recipe.yieldCount);
	if (!perBatch || !(perBatch > 0)) return null;
	const batches = Math.max(1, Math.ceil(shortBase / perBatch - EPSILON));
	const outline = await recipeOutline(db, recipe.id, batches, p.position);
	return {
		recipeId: recipe.id,
		recipeName: recipe.name,
		stagePosition: p.position,
		batches,
		needs: outline ? outlineNeeds(outline.blocks).needs : new Map()
	};
}
