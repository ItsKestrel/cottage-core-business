import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import type { LayoutServerLoad } from './$types';

// Make pages lock on the baking auto-lock, not the main one.
export const load: LayoutServerLoad = () => ({
	lockMinutes: getSettings(getDb())?.bakingLockMinutes ?? 60
});
