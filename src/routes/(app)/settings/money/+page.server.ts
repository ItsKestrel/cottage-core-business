import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/server/settings';
import { cardActions, pickEdit } from '../../../../lib/server/settings-form';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => ({
	settings: getSettings(getDb()),
	edit: pickEdit(url, ['tax', 'cost'])
});

export const actions = cardActions('tax', 'cost');
