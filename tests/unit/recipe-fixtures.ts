import type { AppDb } from '../../src/lib/server/db';
import { lots, makeSessions } from '../../src/lib/server/db/schema';
import type { RecipeDraft, RecipeLineDraft, StageDraft } from '../../src/lib/recipe-draft';

/** A storing count stage keyed `s1`, Finished when it is a recipe's last stage. */
export const stageDraft = (over: Partial<StageDraft> = {}): StageDraft => ({
	key: 's1',
	name: 'Make',
	stores: true,
	kit: false,
	unit: 'count',
	countLabel: '',
	amountPerBatch: '',
	amountUnit: 'g',
	outputName: '',
	...over
});

export const ingDraft = (
	itemId: string,
	over: Partial<Extract<RecipeLineDraft, { kind: 'ingredient' }>> = {}
): RecipeLineDraft => ({
	key: 'l' + Math.random(),
	kind: 'ingredient',
	itemId,
	amount: '500',
	unit: 'g',
	stage: 's1',
	container: null,
	...over
});

export const recipeDraft = (over: Partial<RecipeDraft> = {}): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '12',
	notes: '',
	categoryId: '',
	newCategory: '',
	stages: [stageDraft()],
	containers: [],
	lines: [],
	steps: [],
	...over
});

/** An open lot of a made item, inserted directly (Make sessions come in a later task). */
export function insertLot(
	db: AppDb,
	itemId: string,
	over: Partial<typeof lots.$inferInsert> = {}
): string {
	const id = crypto.randomUUID();
	const now = Date.now();
	db.insert(lots)
		.values({
			id,
			itemId,
			itemName: 'lot',
			location: 'fridge',
			madeBase: 600,
			remainingBase: 600,
			basePerBatch: 600,
			unitLabel: 'g',
			occurredAt: now,
			createdAt: now,
			...over
		})
		.run();
	return id;
}

/** A bare Make session row for a recipe, so lots can name where they came from. */
export function insertSession(db: AppDb, recipeId: string): string {
	const id = crypto.randomUUID();
	const now = Date.now();
	db.insert(makeSessions)
		.values({
			id,
			recipeId,
			recipeName: 'x',
			batches: 1,
			costCents: 0,
			costIncomplete: false,
			occurredAt: now,
			createdAt: now
		})
		.run();
	return id;
}
