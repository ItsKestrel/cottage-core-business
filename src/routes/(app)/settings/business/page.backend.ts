import { getSettings } from '../../../../lib/core/settings';
import { pickEdit } from '../../../../lib/core/settings-form';
import { cardActions } from '../../../../lib/backend/settings-form';
import type { BackendEvent } from '../../../../lib/backend/types';

export const load = async ({ db, url }: BackendEvent) => ({
	settings: await getSettings(db),
	timeZones: Intl.supportedValuesOf('timeZone'),
	edit: pickEdit(url, ['business'])
});

export const actions = cardActions('business');
