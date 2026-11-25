import { getDb } from '../../../lib/server/db';
import { expenseTotals, listExpenses } from '../../../lib/server/expenses/expenses';
import { getSettings } from '../../../lib/server/settings';
import { businessDate, ymdText } from '../../../lib/dates';
import { formatMoney } from '../../../lib/money';
import type { PageServerLoad } from './$types';

const LOCALE = 'en-US';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const pad = (n: number) => String(n).padStart(2, '0');

/** Shifts a YYYY-MM by whole months. */
function shiftMonth(month: string, by: number): string {
	const [y, m] = month.split('-').map(Number);
	const t = y * 12 + (m - 1) + by;
	return `${String(Math.floor(t / 12)).padStart(4, '0')}-${pad((t % 12) + 1)}`;
}

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const today = businessDate(new Date(), s?.timezone ?? 'UTC');
	const current = `${today.year}-${pad(today.month)}`;
	const asked = url.searchParams.get('month') ?? '';
	const month = MONTH.test(asked) ? asked : current;
	const money = (c: number) => formatMoney(c, currency, LOCALE);

	const totals = expenseTotals(db, { from: `${month}-01`, to: `${month}-31` });
	const [y, m] = month.split('-').map(Number);
	return {
		month,
		monthLabel: new Intl.DateTimeFormat(LOCALE, {
			timeZone: 'UTC',
			month: 'long',
			year: 'numeric'
		}).format(new Date(Date.UTC(y, m - 1, 15))),
		prevMonth: shiftMonth(month, -1),
		nextMonth: month < current ? shiftMonth(month, 1) : null,
		businessText: money(totals.businessCents),
		personalText: totals.personalCents === 0 ? null : money(totals.personalCents),
		categories: totals.byCategory.map((c) => ({
			id: c.categoryId,
			name: c.name,
			text: money(c.cents)
		})),
		rows: listExpenses(db, { month }).map((r) => ({
			id: r.id,
			date: ymdText(r.spentOn),
			payeeName: r.payeeName,
			categoryText: r.categoryText,
			businessText: money(r.businessCents),
			paidText: r.amountCents === r.businessCents ? null : money(r.amountCents),
			hasReceipt: r.hasReceipt
		}))
	};
};
