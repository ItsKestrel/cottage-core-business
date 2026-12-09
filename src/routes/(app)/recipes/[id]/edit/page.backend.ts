import { error } from '@sveltejs/kit';
import { editorData } from '../../../../../lib/core/recipes/editor';
import { saveFromForm } from '../../../../../lib/backend/recipes/save-form';
import { getRecipe, toDraft } from '../../../../../lib/core/recipes/recipes';
import { parseViewPref, VIEW_COOKIE } from '../../../../../lib/view-pref';
import type { BackendActions, BackendEvent } from '../../../../../lib/backend/types';

export const load = async ({ db, params, host }: BackendEvent) => {
	const recipe = await getRecipe(db, params.id);
	if (!recipe) error(404, 'Recipe not found');
	const draft = toDraft(recipe);
	return {
		...(await editorData(db, draft, recipe.id)),
		draft,
		id: recipe.id,
		name: recipe.name,
		view: parseViewPref(host.devicePref(VIEW_COOKIE))
	};
};

export const actions = {
	default: async ({ db, formData, params }) => {
		if (!(await getRecipe(db, params.id))) error(404, 'Recipe not found');
		return saveFromForm(db, formData, params.id);
	}
} satisfies BackendActions;
