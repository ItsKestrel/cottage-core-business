import { creatorNames } from '../../../lib/core/users';
import { getSettings } from '../../../lib/core/settings';
import { listSessions } from '../../../lib/core/kitchen/make';
import { listPacks } from '../../../lib/core/products/packing';
import { byNewest, packRow, sessionRow } from '../../../lib/core/kitchen/history';
import type { BackendEvent } from '../../../lib/backend/types';

export const load = async ({ db }: BackendEvent) => {
	const { currency, timezone } = (await getSettings(db)) ?? { currency: 'USD', timezone: 'UTC' };
	const { names, many } = await creatorNames(db);
	return {
		showBy: many,
		entries: byNewest([
			...(await listSessions(db)).map((s) => sessionRow(s, currency, timezone, names)),
			...(await listPacks(db)).map((p) => packRow(p, currency, timezone))
		])
	};
};
