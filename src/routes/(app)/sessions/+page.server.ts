import { getDb } from '../../../lib/server/db';
import { getSettings } from '../../../lib/server/settings';
import { listSessions } from '../../../lib/server/kitchen/make';
import { sessionRow } from '../../../lib/server/kitchen/history';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	const { currency, timezone } = getSettings(db) ?? { currency: 'USD', timezone: 'UTC' };
	return { entries: listSessions(db).map((s) => sessionRow(s, currency, timezone)) };
};
