import { getDb } from '../../../../lib/server/db';
import { editorData } from '../../../../lib/core/recipes/editor';
import { saveFromForm } from '../../../../lib/server/recipes/save-form';
import { parseViewPref, VIEW_COOKIE } from '../../../../lib/view-pref';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ cookies }) =>
	runExclusive(async () => ({
		...(await editorData(getDb())),
		view: parseViewPref(cookies.get(VIEW_COOKIE))
	}));

export const actions: Actions = {
	default: async ({ request }) => {
		const data = await request.formData();
		return runExclusive(async () => saveFromForm(getDb(), data));
	}
};
