import { fail, redirect } from '@sveltejs/kit';
import { setFlashCookie } from '../../../lib/server/auth/cookies';
import { getDb } from '../../../lib/server/db';
import { ValidationError } from '../../../lib/server/errors';
import { listProducts } from '../../../lib/server/products/products';
import { stockByProduct } from '../../../lib/server/products/stock';
import { eventChoice, EVENT_COOKIE } from '../../../lib/server/selling/event-choice';
import {
	recordLeftovers,
	type LeftoverOutcome,
	type LeftoversInput
} from '../../../lib/server/selling/leftovers';
import { FLASH_COOKIE } from '../flash';
import type { Actions, PageServerLoad } from './$types';

const OUTCOMES: LeftoverOutcome[] = ['stock', 'frozen', 'given_away', 'tossed'];

/** End of day: the products with fresh stock left. No costs here, like the selling screen. */
export const load: PageServerLoad = ({ cookies }) => {
	const db = getDb();
	const stock = stockByProduct(db);
	const { event } = eventChoice(db, cookies.get(EVENT_COOKIE), Date.now());
	return {
		event,
		rows: listProducts(db)
			.map((p) => ({ id: p.id, name: p.name, fresh: stock.get(p.id)?.fresh ?? 0 }))
			.filter((p) => p.fresh > 0)
	};
};

export const actions: Actions = {
	/** Fields are `outcome-<productId>`, `qty-<productId>` and `reason-<productId>`. */
	save: async ({ request, locals, cookies, url }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const form = await request.formData();
		const db = getDb();
		const now = Date.now();
		const stock = stockByProduct(db);
		const entries: LeftoversInput['entries'] = [];
		for (const p of listProducts(db)) {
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
		const { event } = eventChoice(db, cookies.get(EVENT_COOKIE), now);
		try {
			recordLeftovers(db, {
				id: String(form.get('saveId') ?? ''),
				eventId: event?.id ?? null,
				occurredAt: now,
				userId: locals.user.id,
				entries
			});
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { message: Object.values(e.fields)[0] ?? 'Check the leftovers' });
			throw e;
		}
		setFlashCookie(cookies, url, FLASH_COOKIE, 'Saved leftovers', '/sell');
		redirect(303, '/sell');
	}
};
