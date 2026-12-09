import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/core/errors';
import { listProducts } from '../../../lib/core/products/products';
import { stockByProduct } from '../../../lib/core/products/stock';
import { todayEvents } from '../../../lib/core/events/events';
import {
	recordLeftovers,
	type LeftoverOutcome,
	type LeftoversInput
} from '../../../lib/core/selling/leftovers';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

const OUTCOMES: LeftoverOutcome[] = ['stock', 'frozen', 'given_away', 'tossed'];

/** End of day: the products with fresh stock left. No costs here, like the selling screen. */
export const load: PageServerLoad = () =>
	runExclusive(async () => {
		const db = getDb();
		const stock = await stockByProduct(db);
		// The page picks the event on the device, from these.
		const { events, today, timezone } = await todayEvents(db, Date.now());
		return {
			events: events.map((e) => ({ id: e.id, name: e.name })),
			today,
			timezone,
			rows: (await listProducts(db))
				.map((p) => ({ id: p.id, name: p.name, fresh: stock.get(p.id)?.fresh ?? 0 }))
				.filter((p) => p.fresh > 0)
		};
	});

export const actions: Actions = {
	/** Fields are `outcome-<productId>`, `qty-<productId>` and `reason-<productId>`. */
	save: async ({ request, locals }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			if (!locals.session || !locals.user) redirect(303, '/login');
			const db = getDb();
			const now = Date.now();
			const stock = await stockByProduct(db);
			const entries: LeftoversInput['entries'] = [];
			for (const p of await listProducts(db)) {
				const outcome = form.get(`outcome-${p.id}`);
				if (typeof outcome !== 'string' || outcome === 'stock') continue;
				if (!OUTCOMES.includes(outcome as LeftoverOutcome))
					return fail(400, { message: 'Choose what happens to each product' });
				const fresh = stock.get(p.id)?.fresh ?? 0;
				const qtyText = String(form.get(`qty-${p.id}`) ?? '').trim();
				const qty = qtyText === '' ? fresh : Number(qtyText);
				if (qty === 0) continue;
				const reason = form.get(`reason-${p.id}`);
				entries.push({
					productId: p.id,
					qty,
					outcome: outcome as LeftoverOutcome,
					reason: typeof reason === 'string' ? reason : undefined
				});
			}
			// The device posts its pick: one of today's events, or blank for none.
			const eventId = String(form.get('eventId') ?? '');
			if (eventId !== '' && !(await todayEvents(db, now)).events.some((e) => e.id === eventId))
				return fail(400, { message: 'That event is not on today' });
			try {
				await recordLeftovers(db, {
					id: String(form.get('saveId') ?? ''),
					eventId: eventId || null,
					occurredAt: now,
					userId: locals.user.id,
					entries
				});
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { message: Object.values(e.fields)[0] ?? 'Check the leftovers' });
				throw e;
			}
			return { saved: true };
		});
	}
};
