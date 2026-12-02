export type RecipeGroup<T> = { id: string; name: string; anchor: string; recipes: T[] };

const byName = (a: { name: string }, b: { name: string }) =>
	a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/** Group recipes under their active categories, in category order, with the rest last. */
export function groupRecipes<T extends { name: string; categoryId: string | null }>(
	recipes: T[],
	categories: { id: string; name: string }[]
): RecipeGroup<T>[] {
	if (categories.length === 0) {
		return [{ id: '', name: '', anchor: '', recipes: [...recipes].sort(byName) }];
	}
	const known = new Set(categories.map((c) => c.id));
	const groups: RecipeGroup<T>[] = categories.map((c) => ({
		id: c.id,
		name: c.name,
		anchor: `cat-${c.id}`,
		recipes: recipes.filter((r) => r.categoryId === c.id).sort(byName)
	}));
	groups.push({
		id: '',
		name: 'No category',
		anchor: 'no-category',
		recipes: recipes.filter((r) => r.categoryId === null || !known.has(r.categoryId)).sort(byName)
	});
	return groups.filter((g) => g.recipes.length > 0);
}
