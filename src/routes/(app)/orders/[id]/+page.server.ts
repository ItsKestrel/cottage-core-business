import { error, fail } from '@sveltejs/kit';
import { and, count, eq, lte } from 'drizzle-orm';
import { getDb } from '../../../../lib/server/db';
import { customers, orders } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import {
	HAND_STATUSES,
	getOrder,
	isOpen,
	orderTitle,
	setOrderBatches,
	setStatusByHand,
	type HandStatus
} from '../../../../lib/server/orders/orders';
import { orderNeeds } from '../../../../lib/server/orders/needs';
import { getSettings } from '../../../../lib/server/settings';
import { parseAmount } from '../../../../lib/amount';
import { todayYmd } from '../../../../lib/dates';
import { discountText } from '../../../../lib/discount-text';
import { formatMoney } from '../../../../lib/money';
import { STATUS_TEXT, daysAway, dueText, ordinal } from '../../../../lib/order-text';
import { bpsToPercent } from '../../../../lib/tax-rate';
import type { Actions, PageServerLoad } from './$types';

const TABS = ['overview', 'kitchen', 'payments'] as const;

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const s = getSettings(db);
	const today = todayYmd(s?.timezone ?? 'UTC');
	const o = getOrder(db, params.id, today);
	if (!o) error(404, 'Order not found');
	const money = (c: number) => formatMoney(c, s?.currency ?? 'USD', 'en-US');
	const c = db.select().from(customers).where(eq(customers.id, o.customerId)).get();
	// This is the customer's nth order.
	const nth =
		db
			.select({ n: count() })
			.from(orders)
			.where(and(eq(orders.customerId, o.customerId), lte(orders.number, o.number)))
			.get()?.n ?? 1;
	const tab = TABS.find((t) => t === url.searchParams.get('tab')) ?? 'overview';
	const discount =
		o.discountKind && o.discountValue !== null
			? discountText(
					o.discountKind === 'percent'
						? { kind: 'percent', bps: o.discountValue }
						: { kind: 'amount', cents: o.discountValue }
				)
			: null;
	const needs = orderNeeds(db, o.id);
	return {
		tab,
		kitchen: {
			recipes: needs.recipes.map((r) => ({
				recipeId: r.recipeId,
				recipeName: r.recipeName,
				text: r.text,
				// A recipe with no batch size has no default: the box starts empty.
				batches: r.batches > 0 ? String(r.batches) : '',
				unknownSize: r.basePerBatch === null
			})),
			ingredients: needs.ingredients.map((i) => ({
				itemId: i.itemId,
				itemName: i.itemName,
				amountText: i.amountText,
				onHandText: i.onHandText,
				shortText: i.shortText
			})),
			warnings: needs.warnings,
			shortCount: needs.ingredients.filter((i) => i.shortBase > 0).length
		},
		order: {
			id: o.id,
			title: orderTitle(o),
			status: o.status,
			statusText: STATUS_TEXT[o.status],
			open: isOpen(o.status),
			dueText: dueText(o),
			daysAway: daysAway(o.dueDate, today),
			overdue: o.overdue,
			dueNote: o.dueNote,
			notes: o.notes,
			balanceText: `${money(o.balanceCents)} due`,
			totalText: money(o.totalCents),
			lines: o.lines.map((l) => ({
				id: l.id,
				text: `${l.qty} × ${l.description}`,
				custom: l.kind === 'custom',
				amountText: money(l.qty * l.listPriceCents)
			})),
			// Line and order discounts together, as the order total takes them.
			discountText: o.discountCents > 0 ? `−${money(o.discountCents)}` : null,
			discountLabel: discount ? `Discount ${discount}` : 'Discount',
			taxText:
				o.taxMode === 'off'
					? null
					: o.taxMode === 'added'
						? { label: `Tax ${bpsToPercent(o.taxRateBps)}%`, amount: money(o.taxCents) }
						: {
								label: `Includes ${bpsToPercent(o.taxRateBps)}% tax`,
								amount: money(o.taxCents)
							}
		},
		customer: {
			name: c?.name ?? o.customerName,
			phone: c?.phone ?? null,
			email: c?.email ?? null,
			about: [`${ordinal(nth)} order`, c?.notes].filter(Boolean).join(' · ')
		},
		statuses: HAND_STATUSES.map((v) => ({ value: v, text: STATUS_TEXT[v] }))
	};
};

export const actions: Actions = {
	status: async ({ request, params }) => {
		const status = String((await request.formData()).get('status') ?? '') as HandStatus;
		try {
			setStatusByHand(getDb(), params.id, status);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields });
			throw e;
		}
		return { success: true };
	},
	/** The owner's batches for one recipe; a blank box goes back to the rounded-up default. */
	batches: async ({ request, params }) => {
		const fd = await request.formData();
		const recipeId = String(fd.get('recipeId') ?? '');
		const typed = String(fd.get('batches') ?? '').trim();
		const batches = typed === '' ? null : parseAmount(typed);
		try {
			if (typed !== '' && batches === null)
				throw new ValidationError({ batches: 'Batches must be more than 0, like 2 or 1.5' });
			setOrderBatches(getDb(), params.id, recipeId, batches);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { fields: e.fields });
			throw e;
		}
		return { success: true };
	},
	// Picked up and Cancel order are filled in by the payments and pickup work that follows.
	pickup: () => fail(400, { notice: 'Picked up is coming next' }),
	cancel: () => fail(400, { notice: 'Cancel order is coming next' })
};
