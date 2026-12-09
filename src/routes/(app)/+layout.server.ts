import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { LayoutServerLoad } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

export const load: LayoutServerLoad = ({ locals }) =>
	runExclusive(async () => {
		const db = getDb();
		return {
			...(await shellData(db, locals.user?.displayName ?? '', locals.user?.areas ?? [])),
			autoLockMinutes: (await getSettings(db))?.autoLockMinutes ?? 5
		};
	});
