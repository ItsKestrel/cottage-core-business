import { error, fail } from '@sveltejs/kit';
import { asc } from 'drizzle-orm';
import { getDb } from '../../../../../../lib/server/db';
import { events } from '../../../../../../lib/core/db/schema';
import { ValidationError } from '../../../../../../lib/core/errors';
import { str } from '../../../../../../lib/core/inventory/form';
import { getSale, setSaleEvent, voidSale } from '../../../../../../lib/core/selling/sales';
import { getSettings } from '../../../../../../lib/core/settings';
import { formatMoney } from '../../../../../../lib/money';
import { todayYmd } from '../../../../../../lib/dates';
import { periodQuery, parsePeriod } from '../../../../../../lib/report-period';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../../../lib/core/db/lock';

const LOCALE = 'en-US';

/** Where the owner came from: the period the link carried, else the day of the sale. */
function backHref(url: URL, saleDay: string): string {
	const p = url.searchParams;
	const carried = p.has('p') || p.has('from') || p.has('to');
	const q = carried ? periodQuery(parsePeriod(p, saleDay)) : `p=day&d=${saleDay}`;
	const filters = new URLSearchParams();
	for (const k of ['q', 'pay', 'event']) {
		const v = p.get(k);
		if (v) filters.set(k, v);
	}
	const f = filters.toString();
	return `/reports/sales/booth?${q}${f ? `&${f}` : ''}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export const load: PageServerLoad = ({ params, url }) =>
	runExclusive(async () => {
		const db = getDb();
		const sale = await getSale(db, params.id);
		if (!sale) error(404, 'Sale not found');
		const s = await getSettings(db);
		const timezone = s?.timezone ?? 'UTC';
		const money = (c: number) => formatMoney(Math.round(c), s?.currency ?? 'USD', LOCALE);
		const at = new Date(sale.occurredAt);
		const part = (o: Intl.DateTimeFormatOptions) =>
			new Intl.DateTimeFormat(LOCALE, { timeZone: timezone, ...o }).format(at);
		const saleDay = todayYmd(timezone, at);
		const showYear = saleDay.slice(0, 4) !== todayYmd(timezone).slice(0, 4);
		const day = `${part({ weekday: 'short' })} ${part({ month: 'short' })} ${part({ day: 'numeric' })}`;
		const choices = db
			.select({
				id: events.id,
				name: events.name,
				date: events.date,
				archivedAt: events.archivedAt
			})
			.from(events)
			.orderBy(asc(events.date))
			.all()
			.filter((e) => e.archivedAt === null || e.id === sale.eventId);
		const eventName = sale.eventId
			? (choices.find((e) => e.id === sale.eventId)?.name ?? null)
			: null;
		const subtitle = [
			`${day}${showYear ? `, ${part({ year: 'numeric' })}` : ''}, ${part({ hour: 'numeric', minute: '2-digit' })}`,
			eventName,
			sale.paymentLabel
		]
			.filter(Boolean)
			.join(' · ');
		const taxText =
			sale.taxMode === 'off'
				? null
				: `${sale.taxMode === 'included' ? 'Tax included' : 'Tax'} (${sale.taxRateBps / 100}%)`;
		const products = sale.lines.filter((l) => l.productId !== null).length;
		const profit = sale.totalCents - sale.taxCents - sale.costCents;
		return {
			id: sale.id,
			backHref: backHref(url, saleDay),
			subtitle,
			tiles: [
				{
					label: 'Total',
					value: money(sale.totalCents),
					sub: sale.taxCents > 0 ? `incl. ${money(sale.taxCents)} tax` : null,
					pill: null as string | null
				},
				{
					label: 'Items',
					value: String(sale.lines.reduce((n, l) => n + l.qty, 0)),
					sub: plural(products, 'product'),
					pill: null
				},
				sale.costIncomplete
					? {
							label: 'Gross profit',
							value: '—',
							sub: `cost ${money(sale.costCents)}`,
							pill: 'Cost incomplete'
						}
					: {
							label: 'Gross profit',
							value: money(profit),
							sub: `cost ${money(sale.costCents)}`,
							pill: null
						}
			],
			eventId: sale.eventId,
			events: choices.map((e) => ({ id: e.id, name: `${e.name} (${e.date})` })),
			voided: sale.voidedAt !== null,
			voidReason: sale.voidReason,
			subtotalText: money(sale.subtotalCents),
			discountText: sale.discountCents > 0 ? `-${money(sale.discountCents)}` : null,
			taxLabel: taxText,
			taxText: money(sale.taxCents),
			totalText: money(sale.totalCents),
			lines: sale.lines.map((l) => ({
				id: l.id,
				description: l.description,
				qty: l.qty,
				priceText: money(l.listPriceCents),
				discountText: l.discountCents > 0 ? `-${money(l.discountCents)}` : '—',
				chargedText: money(l.chargedCents),
				costText:
					l.productId === null ? '—' : l.unitCostCents === null ? 'No cost' : money(l.costCents)
			}))
		};
	});

export const actions: Actions = {
	void: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			if (!(await getSale(getDb(), params.id))) error(404, 'Sale not found');
			const reason = str(data, 'reason');
			try {
				await voidSale(getDb(), params.id, reason, Date.now());
			} catch (e) {
				if (e instanceof ValidationError)
					return fail(400, { action: 'void', fields: e.fields, values: { reason } });
				throw e;
			}
			return { action: 'void', ok: true };
		});
	},
	event: async ({ request, params }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			if (!(await getSale(getDb(), params.id))) error(404, 'Sale not found');
			const eventId = str(data, 'eventId') || null;
			try {
				await setSaleEvent(getDb(), params.id, eventId);
			} catch (e) {
				if (e instanceof ValidationError) return fail(400, { action: 'event', fields: e.fields });
				throw e;
			}
			return { action: 'event', ok: true };
		});
	}
};
