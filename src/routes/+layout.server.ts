import { getDb } from '../lib/server/db';
import { getSettings } from '../lib/core/settings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => ({
	signedIn: !!locals.user && !locals.session?.locked,
	// A locked session still syncs (passively), so a queue drains before the PIN is typed.
	hasUser: !!locals.user,
	autoLockMinutes: locals.user ? ((await getSettings(getDb()))?.autoLockMinutes ?? 5) : 5
});
