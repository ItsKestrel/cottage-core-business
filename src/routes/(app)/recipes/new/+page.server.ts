import { getDb } from '../../../../lib/server/db';
import { editorData, saveFromForm } from '../../../../lib/server/recipes/editor';
import { getSettings } from '../../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	// The live "Low margin" flag uses the same threshold as the products page.
	return { ...editorData(db), marginWarningPercent: getSettings(db)?.marginWarningPercent ?? 30 };
};

export const actions: Actions = {
	default: ({ request }) => saveFromForm(getDb(), request)
};
