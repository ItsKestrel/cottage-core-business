import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	const db = getDb();
	return {
		...await shellData(db, locals.user?.displayName ?? '', locals.user?.areas ?? []),
		autoLockMinutes: (await getSettings(db))?.autoLockMinutes ?? 5
	};
};
