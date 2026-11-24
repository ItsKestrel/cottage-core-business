import { getDb } from '../lib/server/db';
import { getSettings } from '../lib/server/settings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
	signedIn: !!locals.user && !locals.session?.locked,
	autoLockMinutes: locals.user ? (getSettings(getDb())?.autoLockMinutes ?? 5) : 5
});
