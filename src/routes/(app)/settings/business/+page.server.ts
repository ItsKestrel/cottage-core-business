import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { pickEdit } from '../../../../lib/core/settings-form';
import { cardActions } from '../../../../lib/server/settings-form';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => ({
		settings: await getSettings(getDb()),
		timeZones: Intl.supportedValuesOf('timeZone'),
		edit: pickEdit(url, ['business'])
	}));

export const actions = cardActions('business');
