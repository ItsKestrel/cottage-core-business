import { error, fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { pinAttemptsRemaining, unlockWithPin } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { formatMoney } from '../../lib/money';
import { todaySummary } from '../../lib/server/selling/sales';
import { getSettings } from '../../lib/server/settings';
import type { Actions } from './$types';

export const actions: Actions = {
	/**
	 * Today's total, for this response only: nothing is stored, and a helper can never see it.
	 * The PIN counts toward the same 5-attempt limit as unlocking.
	 */
	reveal: async ({ request, locals, cookies }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		if (locals.user.role !== 'owner') error(403, 'Not allowed for this account');
		const pin = (await request.formData()).get('pin');
		const db = getDb();
		const now = Date.now();
		const result = await unlockWithPin(
			db,
			locals.session.id,
			typeof pin === 'string' ? pin : '',
			now
		);
		if (result === 'signed_out') {
			clearSessionCookie(cookies);
			redirect(303, '/login?reason=pin');
		}
		if (result === 'wrong')
			return fail(400, {
				revealMessage: 'Wrong PIN',
				remaining: pinAttemptsRemaining(db, locals.session.id)
			});
		const currency = getSettings(db)?.currency ?? 'USD';
		return { todayTotalText: formatMoney(todaySummary(db, now).totalCents, currency) };
	}
};
