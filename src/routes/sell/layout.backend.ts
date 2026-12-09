import { getSettings } from '../../lib/core/settings';
import { can, isSellingOnly } from '../../lib/areas';
import type { BackendEvent } from '../../lib/backend/types';

/**
 * What every Selling mode page shows in its bar. Entering Selling mode is up to the pages that
 * enter it (see `enterSellingOnVisit`): this load doesn't rerun on navigation, and the exit page
 * must never enter it.
 */
export const load = async ({ db, user }: BackendEvent) => ({
	sellingOnly: !user || isSellingOnly(user.areas),
	canSeeTotal: !!user && can(user.areas, 'money'),
	businessName: (await getSettings(db))?.businessName ?? 'My Business'
});
