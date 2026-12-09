import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { BackendEvent } from '../../lib/backend/types';

// Make pages lock on the baking auto-lock, not the main one.
export const load = async ({ db, user }: BackendEvent) => ({
	...(await shellData(db, user?.displayName ?? '', user?.areas ?? [])),
	lockMinutes: (await getSettings(db))?.bakingLockMinutes ?? 60
});
