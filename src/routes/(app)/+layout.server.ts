import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
	const s = getSettings(getDb());
	return {
		businessName: s?.businessName ?? 'My Business',
		displayName: locals.user?.displayName ?? '',
		autoLockMinutes: s?.autoLockMinutes ?? 5
	};
};
