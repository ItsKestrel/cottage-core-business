import { getDb } from '../../../../lib/server/db';
import { editorData, saveFromForm } from '../../../../lib/server/recipes/editor';
import { parseViewPref, VIEW_COOKIE } from '../../../../lib/view-pref';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ cookies }) => ({
	...editorData(getDb()),
	view: parseViewPref(cookies.get(VIEW_COOKIE))
});

export const actions: Actions = {
	default: ({ request }) => saveFromForm(getDb(), request)
};
