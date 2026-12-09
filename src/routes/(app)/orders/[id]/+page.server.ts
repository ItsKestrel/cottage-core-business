import { error, fail } from '@sveltejs/kit';
import { and, count, eq, lte } from 'drizzle-orm';
import { withBack } from '../../../../lib/back-link';
import { getDb } from '../../../../lib/server/db';
import { customers, orderPayments, orders } from '../../../../lib/core/db/schema';
import { ValidationError } from '../../../../lib/core/errors';
import {
	HAND_STATUSES,
	getOrder,
	isOpen,
	orderTitle,
	setOrderBatches,
	setStatusByHand,
	type HandStatus
} from '../../../../lib/core/orders/orders';
import { orderNeeds } from '../../../../lib/core/orders/needs';
import { lineStock, setAside } from '../../../../lib/core/orders/set-aside';
import { madeForOrder, orderProgress } from '../../../../lib/core/orders/status';
import { pickUpOrder, pickupPreview } from '../../../../lib/core/orders/pickup';
import { orderProfit } from '../../../../lib/core/reports/orders';
import { addExtra, listExtras, removeExtra } from '../../../../lib/core/orders/extras';
import { supplyChoices } from '../../../../lib/core/events/supplies';
import { orderExtras } from '../../../../lib/core/db/schema';
import type { UnitId } from '../../../../lib/units';
import { dayText } from '../../../../lib/core/kitchen/dates';
import { WARNINGS_COOKIE, storedToast } from '../../../../lib/core/kitchen/make-view';
import { takeFlashCookie } from '../../../../lib/server/auth/cookies';
import { takeOrderFlash } from '../../../../lib/server/products/pack-flash';
import { creatorName, creatorNames } from '../../../../lib/core/users';
import { getSettings } from '../../../../lib/core/settings';
import { parseAmount } from '../../../../lib/amount';
import { ymdText, todayYmd } from '../../../../lib/dates';
import { formatQty } from '../../../../lib/units';
import { discountText } from '../../../../lib/discount-text';
import { formatMoney, moneyInput, parseMoney } from '../../../../lib/money';
import { listPaymentTypes } from '../../../../lib/core/selling/setup';
import {
	PAYMENT_KINDS,
	cancelOrder,
	recordPayment,
	voidPayment,
	type PaymentKind
} from '../../../../lib/core/orders/payments';
import { STATUS_TEXT, balanceText, daysAway, dueText, ordinal } from '../../../../lib/order-text';
import { bpsToPercent } from '../../../../lib/tax-rate';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

/** A typed dollar amount as cents; blank or not money is a validation error. */
function typedCents(text: string): number {
	try {
		const c = parseMoney(text);
		if (c !== null) return c;
	} catch {
		// falls through to the message below
	}
	throw new ValidationError({ amount: 'Enter an amount like 4.99' });
}

const TABS = ['overview', 'kitchen', 'payments'] as const;

/** A posted form's text fields, to show again after a failed post. */
const formValues = (fd: FormData): Record<string, string> =>
	Object.fromEntries(
		[...fd.entries()].filter((e): e is [string, string] => typeof e[1] === 'string')
	);

/** "1 of 2 made", or "Made" once the batches are covered; nothing for a recipe with no batches. */
function madeText(made: number, batches: number): { madeText: string | null; covered: boolean } {
	if (!(batches > 0))
		return { madeText: made > 0 ? `${formatQty(made)} made` : null, covered: false };
	if (made >= batches - 1e-9) return { madeText: 'Made', covered: true };
	return { madeText: `${formatQty(made)} of ${formatQty(batches)} made`, covered: false };
}

/** The batches still to make, to 2 decimals; the full count when none are left. */
function batchesLeft(batches: number, made: number): number {
	const left = Math.round(Math.max(batches - made, 0) * 100) / 100;
	return left > 0 ? left : batches;
}

/** The Profit card's figures as text; null for a cancelled order. */
function profitView(p: Awaited<ReturnType<typeof orderProfit>>, money: (c: number) => string) {
	if (!p) return null;
	return {
		title: p.kind === 'estimate' ? 'Profit (estimate)' : 'Profit',
		estimate: p.kind === 'estimate',
		salesText: money(p.salesCents),
		refundsText: p.refundsCents !== 0 ? money(p.refundsCents) : null,
		cogsText: money(Math.round(p.cogsCents)),
		expensesText: money(p.expensesCents),
		profitText: money(Math.round(p.profitCents)),
		costsMissing: p.costsMissing,
		missingText: p.missingItems.length
			? `* cost unknown for: ${p.missingItems.join(', ')}`
			: p.costsMissing
				? '* some costs missing'
				: null
	};
}

export const load: PageServerLoad = ({ params, url, cookies }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const today = todayYmd(s?.timezone ?? 'UTC');
		const o = await getOrder(db, params.id, today);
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
		const needs = await orderNeeds(db, o.id);
		const stock = await lineStock(db, o.id);
		const made = await orderProgress(db, o.id, needs.recipes);
		// What is still to use: the batches still to make; nothing once it is picked up or cancelled.
		const closed = o.status === 'picked_up' || o.status === 'cancelled';
		const toUse = closed ? [] : (await orderNeeds(db, o.id, { made })).ingredients;
		const timeZone = s?.timezone ?? 'UTC';
		const byName = creatorName((await creatorNames(db)).names, o.createdBy);
		const live = o.payments.filter((p) => !p.voidedAt);
		const payTypes = (await listPaymentTypes(db)).map((t) => ({ id: t.id, label: t.label }));
		const KIND_TEXT = { deposit: 'Deposit', payment: 'Payment', refund: 'Refund' } as const;
		// Back from a Make session for this order: what it stored, and its warnings.
		// The session set it from the backend, so it is read the way the backend stores it.
		const warned = takeFlashCookie(cookies, WARNINGS_COOKIE, url.pathname);
		const stored = await storedToast(db, url.searchParams.get('made'), warned);
		return {
			tab,
			stored,
			/** Back from packing for this order: what it packed and set aside, once. */
			packed: takeOrderFlash(cookies, url.pathname),
			pay: {
				today,
				totalText: money(o.totalCents),
				paidText: money(o.paidCents),
				balanceLabel: o.balanceCents < 0 ? 'Overpaid' : 'Balance due',
				balanceText: money(Math.abs(o.balanceCents)),
				balanceCents: o.balanceCents,
				// What the form starts with: the balance, and Deposit while nothing is paid.
				amount: o.balanceCents > 0 ? moneyInput(o.balanceCents) : '',
				kind: (o.paidCents === 0 ? 'deposit' : 'payment') as PaymentKind,
				types: payTypes,
				defaultTypeId:
					payTypes.find((t) => t.id === live.at(-1)?.paymentTypeId)?.id ?? payTypes[0]?.id ?? '',
				// The cancel sheet offers the net paid back, to the last payment's type.
				refundAmount: o.paidCents > 0 ? moneyInput(o.paidCents) : '',
				refundText: money(o.paidCents),
				rows: o.payments.map((p) => ({
					id: p.id,
					text: `${ymdText(p.paidOn).replace(/, \d{4}$/, '')} · ${KIND_TEXT[p.kind]} · ${p.paymentLabel}`,
					amountText: money(p.amountCents),
					voided: !!p.voidedAt,
					voidReason: p.voidReason
				}))
			},
			// The Picked up sheet: short stock warns, never blocks.
			pickup: {
				shortages:
					o.status === 'picked_up' || o.status === 'cancelled'
						? []
						: (await pickupPreview(db, o.id)).shortages,
				doneText: o.fulfilment === 'delivery' ? 'Delivered' : 'Picked up'
			},
			kitchen: {
				recipes: needs.recipes.map((r) => ({
					recipeId: r.recipeId,
					recipeName: r.recipeName,
					text: r.text,
					// A recipe with no batch size has no default: the box starts empty.
					batches: r.batches > 0 ? String(r.batches) : '',
					unknownSize: r.basePerBatch === null,
					...madeText(made.get(r.recipeId) ?? 0, r.batches),
					// Make opens the recipe for this order at the batches still to make.
					makeHref:
						r.batches > 0
							? withBack(
									`/make/${r.recipeId}/session?from=scratch&batches=${batchesLeft(r.batches, made.get(r.recipeId) ?? 0)}&order=${o.id}`,
									`/orders/${o.id}`
								)
							: withBack(`/make/${r.recipeId}`, `/orders/${o.id}`)
				})),
				made: (await madeForOrder(db, o.id)).map((m) => ({
					id: m.id,
					text: `${dayText(m.occurredAt, timeZone)} · ${m.recipeName} × ${formatQty(m.batches)} · ${
						m.finished ? 'Finished' : (m.stopStageName ?? 'Stopped')
					}`,
					voided: m.voided
				})),
				ingredients: toUse.map((i) => ({
					itemId: i.itemId,
					itemName: i.itemName,
					amountText: i.amountText,
					onHandText: i.onHandText,
					shortText: i.shortText
				})),
				warnings: needs.warnings,
				allSetAside: needs.allSetAside,
				extras: await listExtras(db, o.id),
				extraChoices: closed ? [] : await supplyChoices(db),
				shortCount: toUse.filter((i) => i.shortBase > 0).length
			},
			order: {
				id: o.id,
				title: orderTitle(o),
				byName,
				takenText: byName
					? `Taken by ${byName} on ${new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(new Date(o.createdAt))}`
					: null,
				status: o.status,
				statusText: STATUS_TEXT[o.status],
				open: isOpen(o.status),
				dueText: dueText(o),
				daysAway: daysAway(o.dueDate, today),
				overdue: o.overdue,
				dueNote: o.dueNote,
				notes: o.notes,
				balanceText: balanceText(o.balanceCents, money),
				paidCents: o.paidCents,
				totalText: money(o.totalCents),
				lines: o.lines.map((l) => {
					const st = stock.get(l.id) ?? { free: null, stockText: null, packUpTo: 0 };
					return {
						id: l.id,
						text: `${l.qty} × ${l.description}`,
						description: l.description,
						custom: l.kind === 'custom',
						amountText: money(l.qty * l.listPriceCents),
						qty: l.qty,
						setAsideQty: l.setAsideQty,
						stockText: st.stockText,
						packUpTo: st.packUpTo,
						// Warn, don't block: more than the free stock can be set aside.
						warnText:
							!closed && st.free !== null && l.setAsideQty > st.free
								? `Only ${st.free} free in stock`
								: null,
						packHref:
							!closed && l.productId && st.packUpTo > 0 && l.setAsideQty < l.qty
								? `/package/${l.productId}?order=${o.id}&line=${l.id}`
								: null
					};
				}),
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
			profit: profitView(await orderProfit(db, o.id), money),
			statuses: HAND_STATUSES.map((v) => ({ value: v, text: STATUS_TEXT[v] }))
		};
	});

export const actions: Actions = {
	addExtra: async ({ request, params }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const values = formValues(fd);
			try {
				await addExtra(getDb(), params.id, {
					itemId: values.itemId ?? '',
					qty: parseAmount(values.qty ?? '') ?? NaN,
					unit: (values.unit ?? '') as UnitId
				});
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'addExtra', fields: e.fields, values });
				throw e;
			}
			return { action: 'addExtra', ok: true };
		});
	},
	removeExtra: async ({ request, params }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const values = formValues(fd);
			try {
				const row = getDb()
					.select()
					.from(orderExtras)
					.where(eq(orderExtras.id, values.extraId ?? ''))
					.get();
				if (!row || row.orderId !== params.id)
					throw new ValidationError({ extra: 'Extra not found' });
				await removeExtra(getDb(), row.id);
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'removeExtra', fields: e.fields, values });
				throw e;
			}
			return { action: 'removeExtra', ok: true };
		});
	},
	status: async ({ request, params }) => {
		const form = await request.formData();
		return runExclusive(async () => {
			const status = String(form.get('status') ?? '') as HandStatus;
			try {
				await setStatusByHand(getDb(), params.id, status);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		});
	},
	/** Sets aside `qty` of one line from stock (0 clears it). */
	setAside: async ({ request, params }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			try {
				await setAside(
					getDb(),
					params.id,
					String(fd.get('lineId') ?? ''),
					// A missing qty is refused, not read as 0.
					Number(String(fd.get('qty') ?? '').trim() || NaN),
					Date.now()
				);
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { message: Object.values(e.fields)[0] ?? e.message });
				throw e;
			}
			return { success: true };
		});
	},
	/** The owner's batches for one recipe; a blank box goes back to the rounded-up default. */
	batches: async ({ request, params }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const recipeId = String(fd.get('recipeId') ?? '');
			const typed = String(fd.get('batches') ?? '').trim();
			const batches = typed === '' ? null : parseAmount(typed);
			try {
				if (typed !== '' && batches === null)
					throw new ValidationError({ batches: 'Batches must be more than 0, like 2 or 1.5' });
				await setOrderBatches(getDb(), params.id, recipeId, batches);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		});
	},
	/** Records a deposit, payment or refund. */
	pay: async ({ request, params, locals }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const kind = String(fd.get('kind') ?? '') as PaymentKind;
			try {
				const amountCents = typedCents(String(fd.get('amount') ?? ''));
				if (!PAYMENT_KINDS.includes(kind))
					throw new ValidationError({ kind: 'Choose Deposit, Payment or Refund' });
				await recordPayment(getDb(), {
					orderId: params.id,
					kind,
					amountCents,
					paymentTypeId: String(fd.get('paymentTypeId') ?? ''),
					paidOn: String(fd.get('paidOn') ?? '') || null,
					userId: locals.user?.id ?? null,
					now: Date.now()
				});
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		});
	},
	voidPayment: async ({ request, params }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			const id = String(fd.get('id') ?? '');
			try {
				const row = getDb().select().from(orderPayments).where(eq(orderPayments.id, id)).get();
				if (!row || row.orderId !== params.id)
					throw new ValidationError({ payment: 'Payment not found' });
				await voidPayment(getDb(), id, String(fd.get('reason') ?? ''), Date.now());
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		});
	},
	/** Marks it picked up (or delivered): its items come out of stock, even when short. */
	pickup: ({ params, locals }) =>
		runExclusive(async () => {
			try {
				await pickUpOrder(getDb(), params.id, locals.user?.id ?? null, Date.now());
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		}),
	/** Cancels the order; `refund=yes` also records the typed refund. */
	cancel: async ({ request, params, locals }) => {
		const fd = await request.formData();
		return runExclusive(async () => {
			try {
				const refund =
					fd.get('refund') === 'yes'
						? {
								amountCents: typedCents(String(fd.get('amount') ?? '')),
								paymentTypeId: String(fd.get('paymentTypeId') ?? '')
							}
						: null;
				await cancelOrder(getDb(), params.id, refund, locals.user?.id ?? null, Date.now());
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { fields: e.fields });
				throw e;
			}
			return { success: true };
		});
	}
};
