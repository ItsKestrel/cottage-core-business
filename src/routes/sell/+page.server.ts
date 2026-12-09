import { error, fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { pinAttemptsRemaining, unlockWithPin } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { can } from '../../lib/areas';
import { formatMoney } from '../../lib/money';
import { taxFor, todayEvents } from '../../lib/core/events/events';
import { menuProductIds } from '../../lib/core/events/menu';
import { heldByProduct } from '../../lib/core/orders/set-aside';
import { listProducts } from '../../lib/core/products/products';
import { stockByProduct } from '../../lib/core/products/stock';
import { todaySummary } from '../../lib/core/selling/sales';
import { listPaymentTypes, listSavedDiscounts } from '../../lib/core/selling/setup';
import { tillStates } from '../../lib/core/selling/till';
import { getSettings } from '../../lib/core/settings';
import type { Actions, PageServerLoad } from './$types';
import { mapSeq } from '../../lib/core/async';
import { runExclusive } from '../../lib/core/db/lock';

/**
 * The selling screen. Nothing here carries a cost: helpers use this screen, and the
 * loader's JSON is checked against /cost|margin/i.
 */
export const load: PageServerLoad = async ({ parent, depends }) => {
	// Outside the lock: the layout's load takes it too.
	await parent();
	// The device refreshes this after a sync, so prices and stock follow the server.
	depends('app:sell');
	return await runExclusive(async () => {
		const db = getDb();
		const now = Date.now();
		const s = await getSettings(db);
		const stock = await stockByProduct(db);
		const held = await heldByProduct(db);
		const { events, today, timezone } = await todayEvents(db, now);
		return {
			currency: s?.currency ?? 'USD',
			products: (await listProducts(db))
				.filter((p) => p.forSale)
				.map((p) => ({
					id: p.id,
					name: p.name,
					priceCents: p.priceCents,
					fresh: stock.get(p.id)?.fresh ?? 0,
					// A count, shown beside Sold out: frozen is kept separately (spec 7.7).
					frozen: stock.get(p.id)?.frozen ?? 0,
					// Set aside for open orders; the tile works out what is free from it, on the device.
					held: held.get(p.id) ?? 0,
					taxable: p.taxable
				})),
			paymentTypes: (await listPaymentTypes(db)).map((p) => ({
				id: p.id,
				label: p.label,
				isCash: p.isCash
			})),
			savedDiscounts: (await listSavedDiscounts(db)).map((d) => ({
				id: d.id,
				label: d.label,
				kind: d.kind,
				value: d.value
			})),
			defaultTax: await taxFor(db, null),
			// Each event's menu, in its planned order: the grid opens on it, online or not.
			events: await mapSeq(events, async (e) => ({ ...e, menu: await menuProductIds(db, e.id) })),
			// Whether each of today's tills has its starting cash; the amounts stay off this screen.
			tills: await tillStates(
				db,
				events.map((e) => e.id),
				today
			),
			today,
			timezone,
			todayCount: (await todaySummary(db, now)).count
		};
	});
};

export const actions: Actions = {
	/**
	 * Today's total, for this response only: nothing is stored, and only a user with Money can see it.
	 * The PIN counts toward the same 5-attempt limit as unlocking.
	 */
	reveal: async ({ request, locals, cookies }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			if (!locals.session || !locals.user) redirect(303, '/login');
			if (!can(locals.user.areas, 'money')) error(403, 'Not allowed for this account');
			const pin = form.get('pin');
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
			const currency = (await getSettings(db))?.currency ?? 'USD';
			return {
				todayTotalText: formatMoney((await todaySummary(db, now)).totalCents, currency, 'en-US')
			};
		});
	}
};
