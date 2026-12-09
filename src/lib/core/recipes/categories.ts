import { asc, eq, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { recipeCategories, recipes } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../inventory/items';
import { movePosition } from '../move-position';

export type RecipeCategory = {
	id: string;
	name: string;
	sortOrder: number;
	archived: boolean;
};

export const RECIPE_CATEGORY_NAME_ERROR = 'Category name must be 1 to 40 characters';
export const RECIPE_CATEGORY_DUPLICATE = 'A category with this name already exists';

type Row = typeof recipeCategories.$inferSelect;

function toCategory(row: Row): RecipeCategory {
	return {
		id: row.id,
		name: row.name,
		sortOrder: row.sortOrder,
		archived: row.archivedAt !== null
	};
}

function getRow(db: CoreDb, id: string): Row {
	const row = db.select().from(recipeCategories).where(eq(recipeCategories.id, id)).get();
	if (!row) throw new ValidationError({ category: 'Category not found' });
	return row;
}

function cleanName(raw: string): string {
	const name = raw.trim().replace(/\s+/g, ' ');
	if (name.length < 1 || name.length > 40)
		throw new ValidationError({ name: RECIPE_CATEGORY_NAME_ERROR });
	return name;
}

function checkName(db: CoreDb, raw: string, selfId: string | null): { name: string; key: string } {
	const name = cleanName(raw);
	const key = nameKey(name);
	const clash = db
		.select({ id: recipeCategories.id })
		.from(recipeCategories)
		.where(eq(recipeCategories.nameKey, key))
		.get();
	if (clash && clash.id !== selfId) throw new ValidationError({ name: RECIPE_CATEGORY_DUPLICATE });
	return { name, key };
}

export function listRecipeCategories(
	db: CoreDb,
	opts: { includeArchived?: boolean } = {}
): RecipeCategory[] {
	return db
		.select()
		.from(recipeCategories)
		.where(opts.includeArchived ? undefined : isNull(recipeCategories.archivedAt))
		.orderBy(asc(recipeCategories.sortOrder), asc(recipeCategories.name))
		.all()
		.map(toCategory);
}

export function addRecipeCategory(db: CoreDb, name: string): RecipeCategory {
	const { name: clean, key } = checkName(db, name, null);
	const last = db
		.select({ sortOrder: recipeCategories.sortOrder })
		.from(recipeCategories)
		.orderBy(asc(recipeCategories.sortOrder))
		.all()
		.at(-1);
	const id = crypto.randomUUID();
	db.insert(recipeCategories)
		.values({
			id,
			name: clean,
			nameKey: key,
			sortOrder: (last?.sortOrder ?? 0) + 1,
			createdAt: Date.now()
		})
		.run();
	return toCategory(getRow(db, id));
}

export function renameRecipeCategory(db: CoreDb, id: string, name: string): RecipeCategory {
	getRow(db, id);
	const { name: clean, key } = checkName(db, name, id);
	db.update(recipeCategories)
		.set({ name: clean, nameKey: key })
		.where(eq(recipeCategories.id, id))
		.run();
	return toCategory(getRow(db, id));
}

/** Swaps with the neighbouring active category. */
export function moveRecipeCategory(db: CoreDb, id: string, dir: -1 | 1): void {
	withTransaction(db, async (t) => {
		getRow(t, id);
		const rows = t
			.select()
			.from(recipeCategories)
			.orderBy(asc(recipeCategories.sortOrder), asc(recipeCategories.name))
			.all()
			.map((r) => ({ id: r.id, position: r.sortOrder, archivedAt: r.archivedAt }));
		movePosition(rows, id, dir, (rowId, sortOrder) =>
			t.update(recipeCategories).set({ sortOrder }).where(eq(recipeCategories.id, rowId)).run()
		);
	});
}

export function archiveRecipeCategory(db: CoreDb, id: string): void {
	getRow(db, id);
	db.update(recipeCategories)
		.set({ archivedAt: Date.now() })
		.where(eq(recipeCategories.id, id))
		.run();
}

/** Keeps the category's sortOrder, so it returns to its old place. */
export function restoreRecipeCategory(db: CoreDb, id: string): void {
	getRow(db, id);
	db.update(recipeCategories).set({ archivedAt: null }).where(eq(recipeCategories.id, id)).run();
}

/** Active (non-archived) recipes per category id. */
export function recipeCountsByCategory(db: CoreDb): Map<string, number> {
	const rows = db
		.select({ id: recipes.categoryId, n: sql<number>`count(*)` })
		.from(recipes)
		.where(isNull(recipes.archivedAt))
		.groupBy(recipes.categoryId)
		.all();
	const out = new Map<string, number>();
	for (const r of rows) if (r.id) out.set(r.id, r.n);
	return out;
}

/** Matches by nameKey, archived categories included. */
export function findRecipeCategoryByName(db: CoreDb, name: string): RecipeCategory | null {
	const row = db
		.select()
		.from(recipeCategories)
		.where(eq(recipeCategories.nameKey, nameKey(cleanName(name))))
		.get();
	return row ? toCategory(row) : null;
}
