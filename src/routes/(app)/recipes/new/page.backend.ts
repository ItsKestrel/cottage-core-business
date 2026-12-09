import { editorData } from '../../../../lib/core/recipes/editor';
import { saveFromForm } from '../../../../lib/backend/recipes/save-form';
import { parseViewPref, VIEW_COOKIE } from '../../../../lib/view-pref';
import type { BackendActions, BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db, host }: BackendEvent) => ({
	...(await editorData(db)),
	view: parseViewPref(host.devicePref(VIEW_COOKIE))
});

export const actions = {
	default: ({ db, formData }) => saveFromForm(db, formData)
} satisfies BackendActions;
