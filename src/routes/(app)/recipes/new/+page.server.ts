import { getDb } from '../../../../lib/server/db';
import { editorData, saveFromForm } from '../../../../lib/server/recipes/editor';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => editorData(getDb());

export const actions: Actions = {
	default: ({ request }) => saveFromForm(getDb(), request)
};
