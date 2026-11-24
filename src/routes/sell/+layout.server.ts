import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
	role: locals.user?.role ?? 'helper',
	businessName: getSettings(getDb())?.businessName ?? 'My Business'
});
