import { error, fail } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getExpense, voidExpense } from '../../../../lib/server/expenses/expenses';
import { str } from '../../../../lib/server/inventory/form';
import { getSettings } from '../../../../lib/server/settings';
import { cascadeMessage } from '../../../../lib/cascade-message';
import { ymdText } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

const LOCALE = 'en-US';
const INLINE_IMAGES = ['image/jpeg', 'image/png', 'image/webp'];

/** A whole count from the query string, or 0. */
function count(url: URL, key: string): number {
	const n = Number(url.searchParams.get(key) ?? 0);
	return Number.isInteger(n) && n > 0 ? n : 0;
}

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const e = getExpense(db, params.id);
	if (!e) error(404, 'Expense not found');
	const currency = getSettings(db)?.currency ?? 'USD';
	const money = (c: number) => formatMoney(c, currency, LOCALE);
	return {
		id: e.id,
		saved: url.searchParams.get('saved') === '1',
		recosted: cascadeMessage({
			sessions: count(url, 'sessions'),
			packs: count(url, 'packs'),
			sales: count(url, 'sales'),
			orders: count(url, 'orders')
		}),
		date: ymdText(e.spentOn),
		payeeName: e.payee.name,
		paymentMethod: e.paymentMethod,
		note: e.note,
		amountText: money(e.amountCents),
		adjustmentText: e.adjustmentCents === 0 ? null : money(e.adjustmentCents),
		businessText: money(e.businessCents),
		personalText: money(e.personalCents),
		voided: e.voided,
		voidReason: e.voidReason,
		receipt:
			e.receiptFile === null
				? null
				: { inline: INLINE_IMAGES.includes(e.receiptMime ?? ''), src: `/expenses/${e.id}/receipt` },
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
				(l.kind === 'stock' || l.kind === 'resale') && l.count !== null && l.priceEachCents !== null
					? `${l.count} x ${money(l.priceEachCents)} each`
					: null,
			amountText: money(l.lineCents)
		}))
	};
};

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		if (!getExpense(getDb(), params.id)) error(404, 'Expense not found');
		const reason = str(data, 'reason');
		let recosted: string | null;
		try {
			recosted = cascadeMessage(voidExpense(getDb(), params.id, reason, Date.now()).cascade);
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: 'void', fields: e.fields, values: { reason } });
			throw e;
		}
		return { action: 'void', ok: true, recosted };
	}
};
