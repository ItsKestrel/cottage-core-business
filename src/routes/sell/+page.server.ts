import { error, fail, redirect } from '@sveltejs/kit';
import { clearSessionCookie } from '../../lib/server/auth/cookies';
import { pinAttemptsRemaining, unlockWithPin } from '../../lib/server/auth/session';
import { getDb } from '../../lib/server/db';
import { formatMoney } from '../../lib/money';
import { ValidationError } from '../../lib/server/errors';
import { taxFor } from '../../lib/server/events/events';
import { EVENT_COOKIE, eventChoice, setEventCookie } from '../../lib/server/selling/event-choice';
import { FLASH_COOKIE } from './flash';
import { undoGiveaway } from '../../lib/server/selling/leftovers';
import { listProducts } from '../../lib/server/products/products';
import { stockByProduct } from '../../lib/server/products/stock';
import {
	getSale,
	recordGiveaway,
	recordSale,
	todaySummary,
	voidSale,
	type GiveawayInput,
	type SaleInput
} from '../../lib/server/selling/sales';
import { listPaymentTypes, listSavedDiscounts } from '../../lib/server/selling/setup';
import { getSettings } from '../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

/** Undo is offered right after a sale; past this it is a void from Sales. */
const UNDO_WINDOW_MS = 5 * 60_000;

/**
 * The selling screen. Nothing here carries a cost: helpers use this screen, and the
 * loader's JSON is checked against /cost|margin/i.
 */
export const load: PageServerLoad = async ({ cookies, parent }) => {
	// After the layout: when it sends a data request on to /sell/enter (a preload, say), the
	// flash below must not be used up by a response nobody sees.
	await parent();
	const db = getDb();
	const now = Date.now();
	const s = getSettings(db);
	const stock = stockByProduct(db);
	const { events, event, needsChoice } = eventChoice(db, cookies.get(EVENT_COOKIE), now);
	// A note left by another /sell page (Saved leftovers), shown once as a toast.
	const flash = cookies.get(FLASH_COOKIE) ?? null;
	if (flash !== null) cookies.delete(FLASH_COOKIE, { path: '/sell' });
	return {
		currency: s?.currency ?? 'USD',
		products: listProducts(db)
			.filter((p) => p.forSale)
			.map((p) => ({
				id: p.id,
				name: p.name,
				priceCents: p.priceCents,
				fresh: stock.get(p.id)?.fresh ?? 0,
				// A count, shown beside Sold out: frozen is kept separately (spec 7.7).
				frozen: stock.get(p.id)?.frozen ?? 0,
				taxable: p.taxable
			})),
		paymentTypes: listPaymentTypes(db).map((p) => ({ id: p.id, label: p.label, isCash: p.isCash })),
		savedDiscounts: listSavedDiscounts(db).map((d) => ({
			id: d.id,
			label: d.label,
			kind: d.kind,
			value: d.value
		})),
		tax: taxFor(db, event?.id ?? null),
		events,
		event,
		needsChoice,
		flash,
		todayCount: todaySummary(db, now).count
	};
};

/** The sale's lines as the toast reads them: "2 Cookie, 1 Brownie". */
const summaryOf = (lines: { qty: number; description: string }[]) =>
	lines.map((l) => `${l.qty} ${l.description}`).join(', ');

const firstMessage = (e: ValidationError) => Object.values(e.fields)[0] ?? 'Check the sale';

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
		return { todayTotalText: formatMoney(todaySummary(db, now).totalCents, currency, 'en-US') };
	},

	/**
	 * Records the posted sale. The id comes from the client and is kept until this succeeds, so
	 * a retry returns the stored sale without a second deduction. The server prices it again.
	 */
	sell: async ({ request, locals }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const raw = (await request.formData()).get('sale');
		let body: Partial<SaleInput>;
		try {
			body = JSON.parse(typeof raw === 'string' ? raw : '');
			if (!body || typeof body !== 'object') throw new SyntaxError('not an object');
		} catch {
			return fail(400, { sellMessage: 'Something went wrong - try again' });
		}
		// A broken or hostile client gets the same 400 as a bad sale, not a 500.
		const lines: unknown[] = Array.isArray(body.lines) ? body.lines : [];
		const shapeOk = lines.every(
			(l) =>
				!!l &&
				typeof l === 'object' &&
				(('productId' in l && typeof l.productId === 'string') ||
					('description' in l && typeof l.description === 'string'))
		);
		if (!shapeOk) return fail(400, { sellMessage: 'Something went wrong - try again' });
		const db = getDb();
		try {
			const sale = recordSale(db, {
				id: typeof body.id === 'string' ? body.id : '',
				occurredAt: Date.now(),
				eventId: typeof body.eventId === 'string' ? body.eventId : null,
				paymentTypeId: typeof body.paymentTypeId === 'string' ? body.paymentTypeId : '',
				cashReceivedCents: body.cashReceivedCents ?? null,
				saleDiscount: body.saleDiscount ?? null,
				lines: lines as SaleInput['lines'],
				userId: locals.user.id
			});
			const currency = getSettings(db)?.currency ?? 'USD';
			return {
				sale: {
					id: sale.id,
					totalCents: sale.totalCents,
					totalText: formatMoney(sale.totalCents, currency, 'en-US'),
					paymentLabel: sale.paymentLabel,
					summary: summaryOf(sale.lines)
				}
			};
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { sellMessage: firstMessage(e) });
			throw e;
		}
	},

	/**
	 * Samples and giveaways: write-offs at cost, no sale and no money. The id comes from the
	 * client and is kept until this succeeds, like a sale's.
	 */
	giveaway: async ({ request, locals }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const raw = (await request.formData()).get('giveaway');
		let body: { id?: unknown; eventId?: unknown; lines?: unknown };
		try {
			body = JSON.parse(typeof raw === 'string' ? raw : '');
			if (!body || typeof body !== 'object') throw new SyntaxError('not an object');
		} catch {
			return fail(400, { sellMessage: 'Something went wrong - try again' });
		}
		const lines: unknown[] = Array.isArray(body.lines) ? body.lines : [];
		const shapeOk = lines.every(
			(l) => !!l && typeof l === 'object' && 'productId' in l && typeof l.productId === 'string'
		);
		if (!shapeOk) return fail(400, { sellMessage: 'Something went wrong - try again' });
		try {
			const ids = recordGiveaway(getDb(), {
				id: typeof body.id === 'string' ? body.id : '',
				occurredAt: Date.now(),
				eventId: typeof body.eventId === 'string' ? body.eventId : null,
				lines: lines as GiveawayInput['lines'],
				userId: locals.user.id
			});
			return { gave: ids.length, ids };
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { sellMessage: firstMessage(e) });
			throw e;
		}
	},

	/** Keeps the event choice for the rest of the business day. */
	chooseEvent: async ({ request, locals, cookies, url }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const id = (await request.formData()).get('eventId');
		const db = getDb();
		const now = Date.now();
		const { events } = eventChoice(db, undefined, now);
		if (typeof id !== 'string' || (id !== 'none' && !events.some((e) => e.id === id)))
			return fail(400, { sellMessage: 'That event is not on today' });
		setEventCookie(cookies, url, id, getSettings(db)?.timezone ?? 'UTC', now);
		return { chosen: id };
	},

	/** Undo right after a giveaway: its write-offs are voided with the reason `Undone`. */
	undoGiveaway: async ({ request, locals }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const ids = (await request.formData())
			.getAll('id')
			.filter((v): v is string => typeof v === 'string');
		try {
			return { undoneGiveaway: undoGiveaway(getDb(), ids, Date.now(), UNDO_WINDOW_MS) };
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { undoMessage: firstMessage(e) });
			throw e;
		}
	},

	/** Undo right after a sale: a void with the reason `Undone`. */
	undo: async ({ request, locals }) => {
		if (!locals.session || !locals.user) redirect(303, '/login');
		const id = (await request.formData()).get('id');
		const db = getDb();
		const now = Date.now();
		const sale = typeof id === 'string' ? getSale(db, id) : null;
		if (!sale) return fail(400, { undoMessage: 'Sale not found' });
		if (now - sale.createdAt > UNDO_WINDOW_MS)
			return fail(400, { undoMessage: 'Too late to undo here - void it from Sales' });
		try {
			voidSale(db, sale.id, 'Undone', now);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { undoMessage: firstMessage(e) });
			throw e;
		}
		return { undone: sale.id };
	}
};
