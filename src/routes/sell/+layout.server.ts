import { enterSelling } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, route }) => {
	const db = getDb();
	// Opening Selling mode keeps the device in it until the PIN is given at /sell/exit. The exit
	// page itself doesn't enter it, so an owner who opens it directly isn't trapped.
	if (
		locals.user?.role === 'owner' &&
		locals.session &&
		!locals.session.selling &&
		route.id !== '/sell/exit'
	) {
		enterSelling(db, locals.session.id, Date.now());
		locals.session.selling = true;
	}
	return {
		role: locals.user?.role ?? 'helper',
		businessName: getSettings(db)?.businessName ?? 'My Business'
	};
};
