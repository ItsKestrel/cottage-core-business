import { fail, redirect } from '@sveltejs/kit';
import type { AppDb } from '../db';
import { ValidationError } from '../../core/errors';
import { parseDraft } from '../../core/recipes/editor';
import { saveRecipe } from '../../core/recipes/recipes';

/** The editor's save: redirects to the recipe, or fails with the field errors and the draft. */
export async function saveFromForm(db: AppDb, request: Request, id?: string) {
	const data = await request.formData();
	const raw = data.get('recipeJson');
	const recipeJson = typeof raw === 'string' ? raw : '';
	const draft = parseDraft(recipeJson);
	if (!draft)
		return fail(400, {
			fields: { form: 'Something went wrong with the recipe - try again' } as Record<
				string,
				string
			>,
			recipeJson
		});
	let saved: string;
	try {
		saved = await saveRecipe(db, draft, id);
	} catch (e) {
		if (e instanceof ValidationError) return fail(400, { fields: e.fields, recipeJson });
		throw e;
	}
	redirect(303, `/recipes/${saved}?saved=1`);
}
