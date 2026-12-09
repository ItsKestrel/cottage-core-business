import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { LayoutServerLoad } from './$types';

// Make pages lock on the baking auto-lock, not the main one.
export const load: LayoutServerLoad = async ({ locals }) => {
	const db = getDb();
	return {
		...await shellData(db, locals.user?.displayName ?? '', locals.user?.areas ?? []),
		lockMinutes: (await getSettings(db))?.bakingLockMinutes ?? 60
	};
};
