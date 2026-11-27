import { error, fail } from '@sveltejs/kit';
import { asc } from 'drizzle-orm';
import { getDb } from '../../../../lib/server/db';
import { events } from '../../../../lib/server/db/schema';
import { ValidationError } from '../../../../lib/server/errors';
import { str } from '../../../../lib/server/inventory/form';
import { getSale, setSaleEvent, voidSale } from '../../../../lib/server/selling/sales';
import { getSettings } from '../../../../lib/server/settings';
import { formatMoney } from '../../../../lib/money';
import type { Actions, PageServerLoad } from './$types';

const LOCALE = 'en-US';

export const load: PageServerLoad = ({ params }) => {
	const db = getDb();
	const sale = getSale(db, params.id);
	if (!sale) error(404, 'Sale not found');
	const s = getSettings(db);
	const money = (c: number) => formatMoney(Math.round(c), s?.currency ?? 'USD', LOCALE);
	const when = new Intl.DateTimeFormat(LOCALE, {
		timeZone: s?.timezone ?? 'UTC',
		dateStyle: 'medium',
		timeStyle: 'short'
	}).format(new Date(sale.occurredAt));
	const choices = db
		.select({ id: events.id, name: events.name, date: events.date, archivedAt: events.archivedAt })
		.from(events)
		.orderBy(asc(events.date))
		.all()
		.filter((e) => e.archivedAt === null || e.id === sale.eventId);
	const taxText =
		sale.taxMode === 'off'
			? null
			: `${sale.taxMode === 'included' ? 'Tax included' : 'Tax'} (${sale.taxRateBps / 100}%)`;
	return {
		id: sale.id,
		when,
		payment: sale.paymentLabel,
		eventId: sale.eventId,
		events: choices.map((e) => ({ id: e.id, name: `${e.name} (${e.date})` })),
		voided: sale.voidedAt !== null,
		voidReason: sale.voidReason,
		subtotalText: money(sale.subtotalCents),
		discountText: sale.discountCents > 0 ? money(sale.discountCents) : null,
		taxLabel: taxText,
		taxText: money(sale.taxCents),
		totalText: money(sale.totalCents),
		costText: money(sale.costCents),
		costIncomplete: sale.costIncomplete,
		lines: sale.lines.map((l) => ({
			id: l.id,
			description: l.description,
			qty: l.qty,
			listText: money(l.listPriceCents),
			discountText: l.discountCents > 0 ? money(l.discountCents) : null,
			chargedText: money(l.chargedCents),
			taxText: money(l.taxCents),
			costText:
				l.productId === null ? null : l.unitCostCents === null ? 'No cost' : money(l.costCents)
		}))
	};
};

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		if (!getSale(getDb(), params.id)) error(404, 'Sale not found');
		const reason = str(data, 'reason');
		try {
			voidSale(getDb(), params.id, reason, Date.now());
		} catch (e) {
			if (e instanceof ValidationError)
				return fail(400, { action: 'void', fields: e.fields, values: { reason } });
			throw e;
		}
		return { action: 'void', ok: true };
	},
	event: async ({ request, params }) => {
		const data = await request.formData();
		if (!getSale(getDb(), params.id)) error(404, 'Sale not found');
		const eventId = str(data, 'eventId') || null;
		try {
			setSaleEvent(getDb(), params.id, eventId);
		} catch (e) {
			if (e instanceof ValidationError) return fail(400, { action: 'event', fields: e.fields });
			throw e;
		}
		return { action: 'event', ok: true };
	}
};
