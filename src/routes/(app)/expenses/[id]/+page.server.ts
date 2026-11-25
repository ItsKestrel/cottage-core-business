import { error, fail, redirect } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { ValidationError } from '../../../../lib/server/errors';
import { getExpense, voidExpense } from '../../../../lib/server/expenses/expenses';
import { str } from '../../../../lib/server/inventory/form';
import { getSettings } from '../../../../lib/server/settings';
import { ymdText } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

const LOCALE = 'en-US';
const INLINE_IMAGES = ['image/jpeg', 'image/png', 'image/webp'];

export const load: PageServerLoad = ({ params, url }) => {
	const db = getDb();
	const e = getExpense(db, params.id);
	if (!e) error(404, 'Expense not found');
	const currency = getSettings(db)?.currency ?? 'USD';
	const money = (c: number) => formatMoney(c, currency, LOCALE);
	return {
		id: e.id,
		saved: url.searchParams.get('saved') === '1',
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
			packageLabel: l.packageLabel,
			description: l.description,
			categoryName: l.categoryName,
			qtyText:
				l.kind === 'stock' && l.count !== null && l.priceEachCents !== null
					? `${l.count} x ${money(l.priceEachCents)} each`
					: null,
			amountText: money(l.lineCents)
		}))
	};
};

type Ctx = { request: Request; params: { id: string } };

async function parse(ctx: Ctx) {
	const data = await ctx.request.formData();
	if (!getExpense(getDb(), ctx.params.id)) error(404, 'Expense not found');
	return { reason: str(data, 'reason') };
}

function voidIt(action: string, reenter: boolean) {
	return async (ctx: Ctx) => {
		const { reason } = await parse(ctx);
		try {
			voidExpense(getDb(), ctx.params.id, reason, Date.now());
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action, fields: e.fields, values: { reason } });
			throw e;
		}
		if (reenter) redirect(303, `/expenses/new?from=${ctx.params.id}`);
		return { action, ok: true };
	};
}

export const actions: Actions = {
	void: voidIt('void', false),
	voidAndReenter: voidIt('voidAndReenter', true)
};
