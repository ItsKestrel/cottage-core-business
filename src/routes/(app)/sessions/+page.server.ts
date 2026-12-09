import { getDb } from '../../../lib/server/db';
import { creatorNames } from '../../../lib/core/users';
import { getSettings } from '../../../lib/core/settings';
import { listSessions } from '../../../lib/core/kitchen/make';
import { listPacks } from '../../../lib/core/products/packing';
import { byNewest, packRow, sessionRow } from '../../../lib/core/kitchen/history';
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
