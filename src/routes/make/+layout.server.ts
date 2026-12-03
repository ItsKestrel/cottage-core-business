import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { shellData } from '../../lib/server/shell';
import type { LayoutServerLoad } from './$types';

// Make pages lock on the baking auto-lock, not the main one.
export const load: LayoutServerLoad = ({ locals }) => {
	const db = getDb();
	return {
		...shellData(db, locals.user?.displayName ?? '', locals.user?.areas ?? []),
		lockMinutes: getSettings(db)?.bakingLockMinutes ?? 60
	};
};
