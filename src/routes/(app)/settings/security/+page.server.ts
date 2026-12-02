import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/server/settings';
import { cardActions, pickEdit } from '../../../../lib/server/settings-form';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => ({
	settings: getSettings(getDb()),
	edit: pickEdit(url, ['locks'])
});

export const actions = cardActions('locks');
