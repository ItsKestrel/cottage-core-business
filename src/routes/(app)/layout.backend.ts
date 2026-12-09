import { getSettings } from '../../lib/core/settings';
import { shellData } from '../../lib/core/shell';
import type { BackendEvent } from '../../lib/backend/types';

export const load = async ({ db, user }: BackendEvent) => ({
	...(await shellData(db, user?.displayName ?? '', user?.areas ?? [])),
	autoLockMinutes: (await getSettings(db))?.autoLockMinutes ?? 5
});
