import { redirect } from '@sveltejs/kit';
import { enterSelling } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/core/settings';
import { can, isSellingOnly } from '../../lib/areas';
import type { LayoutServerLoad } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

export const load: LayoutServerLoad = ({ locals, route, isDataRequest }) =>
	runExclusive(async () => {
		const db = getDb();
		// Opening Selling mode keeps the device in it until the PIN is given at /sell/exit. The exit
		// page itself doesn't enter it, so a user who opens it directly isn't trapped.
		if (
			locals.user &&
			!isSellingOnly(locals.user.areas) &&
			locals.session &&
			!locals.session.selling &&
			route.id !== '/sell/exit'
		) {
			// A link preload is a data request, and a hover must never enter Selling mode. A data
			// request goes by way of /sell/enter, which the router can't preload: a preload drops the
			// redirect, a real click follows it. A full page load is a real visit and enters here.
			if (isDataRequest) redirect(303, '/sell/enter');
			enterSelling(db, locals.session.id, Date.now());
			locals.session.selling = true;
		}
		return {
			sellingOnly: !locals.user || isSellingOnly(locals.user.areas),
			canSeeTotal: !!locals.user && can(locals.user.areas, 'money'),
			businessName: (await getSettings(db))?.businessName ?? 'My Business'
		};
	});
