import { inArray } from 'drizzle-orm';
import { getDb } from '../../../lib/server/db';
import { events } from '../../../lib/server/db/schema';
import { listSales } from '../../../lib/server/selling/sales';
import { getSettings } from '../../../lib/server/settings';
import { localNoonUtc, todayYmd, ymdText } from '../../../lib/dates';
import { formatMoney } from '../../../lib/money';
import type { PageServerLoad } from './$types';

const LOCALE = 'en-US';
const DAY = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The day before or after a YYYY-MM-DD date. */
function shiftDay(ymd: string, by: number): string {
	return new Date(Date.parse(`${ymd}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);
}

const validDate = (s: string) => DATE.test(s) && shiftDay(s, 0) === s;

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const timezone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const money = (c: number) => formatMoney(c, currency, LOCALE);
	const today = todayYmd(timezone);
	const asked = url.searchParams.get('date') ?? '';
	const date = validDate(asked) && asked <= today ? asked : today;

	const [y, m, d] = date.split('-').map(Number);
	const noon = localNoonUtc(y, m, d, timezone);
	// The business day lies within a day of its noon; keep only sales on exactly that date.
	const day = listSales(db, { from: noon - DAY, to: noon + DAY, includeVoided: true }).filter(
		(sale) => todayYmd(timezone, new Date(sale.occurredAt)) === date
	);

	const eventIds = [...new Set(day.flatMap((sale) => (sale.eventId ? [sale.eventId] : [])))];
	const eventNames = new Map(
		eventIds.length
			? db
					.select({ id: events.id, name: events.name })
					.from(events)
					.where(inArray(events.id, eventIds))
					.all()
					.map((e) => [e.id, e.name])
			: []
	);
	const time = new Intl.DateTimeFormat(LOCALE, {
		timeZone: timezone,
		hour: 'numeric',
		minute: '2-digit'
	});
	const live = day.filter((sale) => sale.voidedAt === null);
	const totalCents = live.reduce((sum, sale) => sum + sale.totalCents, 0);
	const taxCents = live.reduce((sum, sale) => sum + sale.taxCents, 0);
	// The day total is what was taken, tax and all; Home's sales are before tax. With tax on any
	// of the day's sales, both numbers show, each labelled.
	const taxed = live.some((sale) => sale.taxMode !== 'off');
	return {
		date,
		dateText: ymdText(date),
		isToday: date === today,
		prevDate: shiftDay(date, -1),
		nextDate: date < today ? shiftDay(date, 1) : null,
		count: live.length,
		dayTotalText: money(totalCents),
		dayTax: taxed
			? { taxText: money(taxCents), beforeTaxText: money(totalCents - taxCents) }
			: null,
		rows: day.map((sale) => ({
			id: sale.id,
			time: time.format(new Date(sale.occurredAt)),
			event: sale.eventId ? (eventNames.get(sale.eventId) ?? null) : null,
			payment: sale.paymentLabel,
			totalText: money(sale.totalCents),
			items: sale.lines.map((l) => `${l.qty} x ${l.description}`).join(', '),
			voided: sale.voidedAt !== null
		}))
	};
};
