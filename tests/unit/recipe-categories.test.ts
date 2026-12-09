import { openDb, type AppDb } from '../../src/lib/server/db';
import { recipes } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import {
	RECIPE_CATEGORY_DUPLICATE,
	addRecipeCategory,
	archiveRecipeCategory,
	listRecipeCategories,
	moveRecipeCategory,
	recipeCountsByCategory,
	renameRecipeCategory,
	restoreRecipeCategory
} from '../../src/lib/core/recipes/categories';

let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const names = async (opts?: { includeArchived?: boolean }) =>
	(await listRecipeCategories(db, opts)).map((c) => c.name);

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('did not throw');
}

describe('recipe categories', () => {
	it('add puts categories in creation order', async () => {
		await addRecipeCategory(db, 'Cookies');
		await addRecipeCategory(db, 'Breads');
		expect(names()).toEqual(['Cookies', 'Breads']);
	});

	it('rejects blank, over 40 characters, and duplicates including archived', async () => {
		expect(fieldsOf(async () => await addRecipeCategory(db, '')).name).toBeTruthy();
		expect(fieldsOf(async () => await addRecipeCategory(db, 'x'.repeat(41))).name).toBeTruthy();
		const pies = await addRecipeCategory(db, 'Pies');
		await archiveRecipeCategory(db, pies.id);
		expect(fieldsOf(async () => await addRecipeCategory(db, 'pies')).name).toBe(RECIPE_CATEGORY_DUPLICATE);
		expect(RECIPE_CATEGORY_DUPLICATE).toBe('A category with this name already exists');
	});

	it("rename to another category's name is refused; own name in new case is allowed", async () => {
		const a = await addRecipeCategory(db, 'Cookies');
		await addRecipeCategory(db, 'Breads');
		expect(fieldsOf(async () => await renameRecipeCategory(db, a.id, 'breads')).name).toBe(
			RECIPE_CATEGORY_DUPLICATE
		);
		expect((await renameRecipeCategory(db, a.id, 'COOKIES')).name).toBe('COOKIES');
		expect(fieldsOf(async () => await renameRecipeCategory(db, 'nope', 'x')).category).toBe(
			'Category not found'
		);
	});

	it('move swaps with the next active neighbour and skips archived', async () => {
		const a = await addRecipeCategory(db, 'A');
		const b = await addRecipeCategory(db, 'B');
		await addRecipeCategory(db, 'C');
		await archiveRecipeCategory(db, b.id);
		await moveRecipeCategory(db, a.id, 1);
		expect(names()).toEqual(['C', 'A']);
		await restoreRecipeCategory(db, b.id);
		expect(names()).toEqual(['C', 'B', 'A']);
	});

	it('move at either end is a no-op', async () => {
		const a = await addRecipeCategory(db, 'A');
		const b = await addRecipeCategory(db, 'B');
		await moveRecipeCategory(db, a.id, -1);
		await moveRecipeCategory(db, b.id, 1);
		expect(names()).toEqual(['A', 'B']);
	});

	it('counts only active recipes', async () => {
		const c = await addRecipeCategory(db, 'Cookies');
		const base = { yieldCount: 1, createdAt: 1, updatedAt: 1, categoryId: c.id };
		db.insert(recipes)
			.values({ id: 'r1', name: 'A', nameKey: 'a', ...base })
			.run();
		db.insert(recipes)
			.values({ id: 'r2', name: 'B', nameKey: 'b', ...base, archivedAt: 2 })
			.run();
		expect((await recipeCountsByCategory(db)).get(c.id)).toBe(1);
	});
});
