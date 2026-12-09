import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const db = getDb();
	return {
		...shellData(db, locals.user?.displayName ?? '', locals.user?.areas ?? []),
		autoLockMinutes: getSettings(db)?.autoLockMinutes ?? 5
	};
};
