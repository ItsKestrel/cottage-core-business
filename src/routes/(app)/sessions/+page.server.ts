import { getDb } from '../../../lib/server/db';
import { creatorNames } from '../../../lib/core/users';
import { getSettings } from '../../../lib/core/settings';
import { listSessions } from '../../../lib/core/kitchen/make';
import { listPacks } from '../../../lib/core/products/packing';
import { byNewest, packRow, sessionRow } from '../../../lib/core/kitchen/history';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = () =>
	runExclusive(async () => {
		const db = getDb();
		const { currency, timezone } = (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC' };
		const { names, many } = await creatorNames(db);
		return {
			showBy: many,
			entries: byNewest([
				...(await listSessions(db)).map((s) => sessionRow(s, currency, timezone, names)),
				...(await listPacks(db)).map((p) => packRow(p, currency, timezone))
			])
		};
	});
