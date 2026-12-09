import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { pickEdit } from '../../../../lib/core/settings-form';
import { cardActions } from '../../../../lib/server/settings-form';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => ({
	settings: await getSettings(getDb()),
	timeZones: Intl.supportedValuesOf('timeZone'),
	edit: pickEdit(url, ['business'])
});

export const actions = cardActions('business');
