import { getDb } from '../../../lib/server/db';
import { creatorNames } from '../../../lib/server/users';
import { getSettings } from '../../../lib/server/settings';
import { listSessions } from '../../../lib/server/kitchen/make';
import { listPacks } from '../../../lib/server/products/packing';
import { byNewest, packRow, sessionRow } from '../../../lib/server/kitchen/history';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const db = getDb();
	const { currency, timezone } = getSettings(db) ?? { currency: 'USD', timezone: 'UTC' };
	const { names, many } = creatorNames(db);
	return {
		showBy: many,
		entries: byNewest([
			...listSessions(db).map((s) => sessionRow(s, currency, timezone, names)),
			...listPacks(db).map((p) => packRow(p, currency, timezone))
		])
	};
};
