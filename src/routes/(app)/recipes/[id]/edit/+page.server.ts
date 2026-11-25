import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { editorData, saveFromForm } from '../../../../../lib/server/recipes/editor';
import { getRecipe, toDraft } from '../../../../../lib/server/recipes/recipes';
import { getSettings } from '../../../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const recipe = getRecipe(db, params.id);
	if (!recipe) error(404, 'Recipe not found');
	const draft = toDraft(recipe);
	return {
		...editorData(db, draft, recipe.id),
		// The live "Low margin" flag uses the same threshold as the products page.
		marginWarningPercent: getSettings(db)?.marginWarningPercent ?? 30,
		draft,
		id: recipe.id,
		name: recipe.name
	};
};

export const actions: Actions = {
	default: ({ request, params }) => {
		const db = getDb();
		if (!getRecipe(db, params.id)) error(404, 'Recipe not found');
		return saveFromForm(db, request, params.id);
	}
};
