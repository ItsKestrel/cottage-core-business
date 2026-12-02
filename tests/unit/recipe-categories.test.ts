import { openDb, type AppDb } from '../../src/lib/server/db';
import { recipes } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import {
	RECIPE_CATEGORY_DUPLICATE,
	addRecipeCategory,
	archiveRecipeCategory,
	listRecipeCategories,
	moveRecipeCategory,
	recipeCountsByCategory,
	renameRecipeCategory,
	restoreRecipeCategory
} from '../../src/lib/server/recipes/categories';

let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const names = (opts?: { includeArchived?: boolean }) =>
	listRecipeCategories(db, opts).map((c) => c.name);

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
	it('add puts categories in creation order', () => {
		addRecipeCategory(db, 'Cookies');
		addRecipeCategory(db, 'Breads');
		expect(names()).toEqual(['Cookies', 'Breads']);
	});

	it('rejects blank, over 40 characters, and duplicates including archived', () => {
		expect(fieldsOf(() => addRecipeCategory(db, '')).name).toBeTruthy();
		expect(fieldsOf(() => addRecipeCategory(db, 'x'.repeat(41))).name).toBeTruthy();
		const pies = addRecipeCategory(db, 'Pies');
		archiveRecipeCategory(db, pies.id);
		expect(fieldsOf(() => addRecipeCategory(db, 'pies')).name).toBe(RECIPE_CATEGORY_DUPLICATE);
		expect(RECIPE_CATEGORY_DUPLICATE).toBe('A category with this name already exists');
	});

	it("rename to another category's name is refused; own name in new case is allowed", () => {
		const a = addRecipeCategory(db, 'Cookies');
		addRecipeCategory(db, 'Breads');
		expect(fieldsOf(() => renameRecipeCategory(db, a.id, 'breads')).name).toBe(
			RECIPE_CATEGORY_DUPLICATE
		);
		expect(renameRecipeCategory(db, a.id, 'COOKIES').name).toBe('COOKIES');
		expect(fieldsOf(() => renameRecipeCategory(db, 'nope', 'x')).category).toBe(
			'Category not found'
		);
	});

	it('move swaps with the next active neighbour and skips archived', () => {
		const a = addRecipeCategory(db, 'A');
		const b = addRecipeCategory(db, 'B');
		addRecipeCategory(db, 'C');
		archiveRecipeCategory(db, b.id);
		moveRecipeCategory(db, a.id, 1);
		expect(names()).toEqual(['C', 'A']);
		restoreRecipeCategory(db, b.id);
		expect(names()).toEqual(['C', 'B', 'A']);
	});

	it('move at either end is a no-op', () => {
		const a = addRecipeCategory(db, 'A');
		const b = addRecipeCategory(db, 'B');
		moveRecipeCategory(db, a.id, -1);
		moveRecipeCategory(db, b.id, 1);
		expect(names()).toEqual(['A', 'B']);
	});

	it('counts only active recipes', () => {
		const c = addRecipeCategory(db, 'Cookies');
		const base = { yieldCount: 1, createdAt: 1, updatedAt: 1, categoryId: c.id };
		db.insert(recipes)
			.values({ id: 'r1', name: 'A', nameKey: 'a', ...base })
			.run();
		db.insert(recipes)
			.values({ id: 'r2', name: 'B', nameKey: 'b', ...base, archivedAt: 2 })
			.run();
		expect(recipeCountsByCategory(db).get(c.id)).toBe(1);
	});
});
