import { getDb } from '../../../../lib/server/db';
import { editorData } from '../../../../lib/core/recipes/editor';
import { saveFromForm } from '../../../../lib/server/recipes/save-form';
import { parseViewPref, VIEW_COOKIE } from '../../../../lib/view-pref';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies }) => ({
	...await editorData(getDb()),
	view: parseViewPref(cookies.get(VIEW_COOKIE))
});

export const actions: Actions = {
	default: ({ request }) => saveFromForm(getDb(), request)
};
