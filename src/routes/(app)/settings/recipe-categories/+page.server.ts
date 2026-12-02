import { getDb } from '../../../../lib/server/db';
import { dir, handler, str } from '../../../../lib/server/form-action';
import {
	addRecipeCategory,
	archiveRecipeCategory,
	listRecipeCategories,
	moveRecipeCategory,
	recipeCountsByCategory,
	renameRecipeCategory,
	restoreRecipeCategory
} from '../../../../lib/server/recipes/categories';
import type { Actions, PageServerLoad } from './$types';

const recipesText = (n: number) => (n === 0 ? 'No recipes' : n === 1 ? '1 recipe' : `${n} recipes`);

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const counts = recipeCountsByCategory(db);
	const all = listRecipeCategories(db, { includeArchived: true }).map((c) => {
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

export const actions: Actions = {
	add: handler('add', (data) => {
		addRecipeCategory(getDb(), str(data, 'name'));
	}),
	rename: handler('rename', (data) => {
		renameRecipeCategory(getDb(), str(data, 'id'), str(data, 'name'));
	}),
	move: handler('move', (data) => {
		moveRecipeCategory(getDb(), str(data, 'id'), dir(data));
	}),
	archive: handler('archive', (data) => {
		archiveRecipeCategory(getDb(), str(data, 'id'));
	}),
	restore: handler('restore', (data) => {
		restoreRecipeCategory(getDb(), str(data, 'id'));
	})
};
