import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/server/settings';
import { cardActions, pickEdit } from '../../../../lib/server/settings-form';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => ({
	settings: getSettings(getDb()),
	timeZones: Intl.supportedValuesOf('timeZone'),
	edit: pickEdit(url, ['business'])
});

export const actions = cardActions('business');
