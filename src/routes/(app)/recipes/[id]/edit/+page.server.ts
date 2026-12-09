import { error } from '@sveltejs/kit';
import { getDb } from '../../../../../lib/server/db';
import { editorData } from '../../../../../lib/core/recipes/editor';
import { saveFromForm } from '../../../../../lib/server/recipes/save-form';
import { getRecipe, toDraft } from '../../../../../lib/core/recipes/recipes';
import { parseViewPref, VIEW_COOKIE } from '../../../../../lib/view-pref';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ params, cookies }) =>
	runExclusive(async () => {
		const db = getDb();
		const recipe = await getRecipe(db, params.id);
		if (!recipe) error(404, 'Recipe not found');
		const draft = toDraft(recipe);
		return {
			...(await editorData(db, draft, recipe.id)),
			draft,
			id: recipe.id,
			name: recipe.name,
			view: parseViewPref(cookies.get(VIEW_COOKIE))
		};
	});

export const actions: Actions = {
	default: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const db = getDb();
			if (!(await getRecipe(db, params.id))) error(404, 'Recipe not found');
			return saveFromForm(db, data, params.id);
		});
	}
};
