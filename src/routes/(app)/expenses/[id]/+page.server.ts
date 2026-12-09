import { error, fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { getDb, type AppDb } from '../../../../lib/server/db';
import { orders } from '../../../../lib/core/db/schema';
import { ValidationError } from '../../../../lib/core/errors';
import { getEvent } from '../../../../lib/core/events/events';
import { orderTitle } from '../../../../lib/core/orders/orders';
import { dayText } from '../../../../lib/order-text';
import { todayYmd } from '../../../../lib/dates';
import { getExpense, voidExpense } from '../../../../lib/core/expenses/expenses';
import { str } from '../../../../lib/core/inventory/form';
import { creatorName, creatorNames } from '../../../../lib/core/users';
import { getSettings } from '../../../../lib/core/settings';
import { cascadeMessage } from '../../../../lib/cascade-message';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

const LOCALE = 'en-US';
const INLINE_IMAGES = ['image/jpeg', 'image/png', 'image/webp'];

/** A whole count from the query string, or 0. */
function count(url: URL, key: string): number {
	const n = Number(url.searchParams.get(key) ?? 0);
	return Number.isInteger(n) && n > 0 ? n : 0;
}

/** What the expense was for, as a link: the event, or the order. */
async function tagOf(
	db: AppDb,
	eventId: string | null,
	orderId: string | null
): Promise<{ label: string; href: string | null } | null> {
	if (eventId) {
		const ev = await getEvent(db, eventId);
		if (!ev) return null;
		return {
			label: `${ev.name} · ${dayText(ev.date)}`,
			// An archived event has no page.
			href: ev.archivedAt === null ? `/events/${ev.id}` : null
		};
	}
	if (orderId) {
		const o = db
			.select({ number: orders.number, customerName: orders.customerName })
			.from(orders)
			.where(eq(orders.id, orderId))
			.get();
		return o ? { label: orderTitle(o), href: `/orders/${orderId}` } : null;
	}
	return null;
}

/** "Fri Nov 28" this year, "Fri Nov 28, 2025" otherwise. */
function spentText(ymd: string, thisYear: string): string {
	const day = dayText(ymd).replace(',', '');
	return ymd.slice(0, 4) === thisYear ? day : `${day}, ${ymd.slice(0, 4)}`;
}

export const load: PageServerLoad = ({ params, url }) =>
	runExclusive(async () => {
		const db = getDb();
		const e = await getExpense(db, params.id);
		if (!e) error(404, 'Expense not found');
		const settings = await getSettings(db);
		const currency = settings?.currency ?? 'USD';
		const thisYear = todayYmd(settings?.timezone ?? 'UTC').slice(0, 4);
		const money = (c: number) => formatMoney(c, currency, LOCALE);
		const byName = creatorName((await creatorNames(db)).names, e.createdBy);
		return {
			id: e.id,
			saved: url.searchParams.get('saved') === '1',
			recosted: cascadeMessage({
				sessions: count(url, 'sessions'),
				packs: count(url, 'packs'),
				sales: count(url, 'sales'),
				orders: count(url, 'orders')
			}),
			// "Fri Nov 28 · Visa", with the year when it isn't this year: "Fri Nov 28, 2025 · Visa"
			subtitle: [
				spentText(e.spentOn, thisYear),
				e.paymentMethod,
				byName ? `Added by ${byName}` : null
			]
				.filter(Boolean)
				.join(' · '),
			byName,
			payeeName: e.payee.name,
			note: e.note,
			totalText: money(e.businessCents),
			// What the receipt says, shown only when it isn't the total.
			receiptTotalText: e.amountCents === e.businessCents ? null : money(e.amountCents),
			itemCount: e.lines.length,
			adjustmentText: e.adjustmentCents === 0 ? null : money(e.adjustmentCents),
			voided: e.voided,
			voidReason: e.voidReason,
			tag: await tagOf(db, e.eventId, e.orderId),
			receipt:
				e.receiptFile === null
					? null
					: {
							inline: INLINE_IMAGES.includes(e.receiptMime ?? ''),
							src: `/expenses/${e.id}/receipt`
						},
			lines: e.lines.map((l) => ({
				id: l.id,
				kind: l.kind,
				itemId: l.itemId,
				itemName: l.itemName,
				productId: l.productId,
				productName: l.productName,
				packageLabel: l.packageLabel,
				description: l.description,
				categoryName: l.categoryName,
				qtyText:
					(l.kind === 'stock' || l.kind === 'resale') &&
					l.count !== null &&
					l.priceEachCents !== null
						? `${l.count} x ${money(l.priceEachCents)} each`
						: null,
				amountText: money(l.lineCents)
			}))
		};
	});

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			if (!(await getExpense(getDb(), params.id))) error(404, 'Expense not found');
			const reason = str(data, 'reason');
			let recosted: string | null;
			try {
				recosted = cascadeMessage(
					(await voidExpense(getDb(), params.id, reason, Date.now())).cascade
				);
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'void', fields: e.fields, values: { reason } });
				throw e;
			}
			return { action: 'void', ok: true, recosted };
		});
	}
};
