import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { monthLabel } from '../../lib/dates';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const s = getSettings(getDb());
	const timezone = s?.timezone ?? 'UTC';
	return {
		monthLabel: monthLabel(new Date(), timezone),
		currency: s?.currency ?? 'USD',
		salesCents: 0,
		expensesCents: 0,
		netCents: 0
	};
};
