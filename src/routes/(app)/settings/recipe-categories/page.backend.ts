import { dir, handler, str } from '../../../../lib/backend/action';
import {
	addRecipeCategory,
	archiveRecipeCategory,
	listRecipeCategories,
	moveRecipeCategory,
	recipeCountsByCategory,
	renameRecipeCategory,
	restoreRecipeCategory
} from '../../../../lib/core/recipes/categories';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

const recipesText = (n: number) => (n === 0 ? 'No recipes' : n === 1 ? '1 recipe' : `${n} recipes`);

export const load = async ({ db, url }: BackendEvent) => {
	const counts = await recipeCountsByCategory(db);
	const all = (await listRecipeCategories(db, { includeArchived: true })).map((c) => {
		const count = counts.get(c.id) ?? 0;
		return { id: c.id, name: c.name, detail: recipesText(count), count, archived: c.archived };
	});
	const items = all.filter((c) => !c.archived);
	const want = url.searchParams.get('item');
	return {
		items,
		archived: all.filter((c) => c.archived),
		selected: items.find((c) => c.id === want)?.id ?? null,
		adding: url.searchParams.get('add') === '1'
	};
};

export const actions = {
	add: handler('add', async (data, { db }) => {
		await addRecipeCategory(db, str(data, 'name'));
	}),
	rename: handler('rename', async (data, { db }) => {
		await renameRecipeCategory(db, str(data, 'id'), str(data, 'name'));
	}),
	move: handler('move', async (data, { db }) => {
		await moveRecipeCategory(db, str(data, 'id'), dir(data));
	}),
	archive: handler('archive', async (data, { db }) => {
		await archiveRecipeCategory(db, str(data, 'id'));
	}),
	restore: handler('restore', async (data, { db }) => {
		await restoreRecipeCategory(db, str(data, 'id'));
	})
} satisfies BackendActions;
