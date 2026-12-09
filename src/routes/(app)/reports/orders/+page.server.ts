import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd, ymdText } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod } from '../../../../lib/report-period';
import { ordersInRange } from '../../../../lib/core/reports/orders';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const today = todayYmd(s?.timezone ?? 'UTC');
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

		const period = parsePeriod(url.searchParams, today);
		const { pickedUp, awaiting } = await ordersInRange(db, period);
		return {
			period,
			today,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: `/reports/export/orders?${periodQuery(period)}`,
			prevHref: `/reports/orders?${periodQuery(shiftPeriod(period, -1))}`,
			nextHref: `/reports/orders?${periodQuery(shiftPeriod(period, 1))}`,
			orders: pickedUp.map((o) => ({
				id: o.id,
				href: `/orders/${o.id}`,
				title: `Order #${o.number} · ${o.customer}`,
				date: ymdText(o.pickedUpOn),
				// Sales before refunds, as on the order page: Sales + Refunds − Cost − Expenses = Order profit.
				salesText: money(o.salesCents),
				refundsText: money(o.refundsCents),
				costText: money(o.cogsCents),
				expensesText: money(o.expensesCents),
				profitText: money(o.profitCents),
				costsMissing: o.costsMissing
			})),
			awaiting: awaiting.map((o) => ({
				id: o.id,
				href: `/orders/${o.id}`,
				title: `Order #${o.number} · ${o.customer}`,
				dueText: ymdText(o.dueDate),
				paidText: money(o.paidCents)
			}))
		};
	});
