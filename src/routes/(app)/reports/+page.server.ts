import { getDb } from '../../../lib/server/db';
import { getSettings } from '../../../lib/server/settings';
import { todayYmd } from '../../../lib/dates';
import { formatMoney } from '../../../lib/money';
import { change } from '../../../lib/report-math';
import {
	buckets,
	comparison,
	parsePeriod,
	periodQuery,
	shiftPeriod,
	type Period
} from '../../../lib/report-period';
import { dayRows, salesSummary } from '../../../lib/server/reports/sales';
import { cashFlow } from '../../../lib/server/reports/cash';
import { productSales } from '../../../lib/server/reports/products';
import type { PageServerLoad } from './$types';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const TOP_SELLERS = 5;
const VS: Record<Exclude<Period['kind'], 'range'>, string> = {
	day: 'vs the day before',
	week: 'vs last week',
	month: 'vs last month',
	year: 'vs last year'
};

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const today = todayYmd(s?.timezone ?? 'UTC');
	// Cost columns are fractional cents; round only for display.
	const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

	const period = parsePeriod(url.searchParams, today);
	const q = periodQuery(period);
	const hrefFor = (p: Period) => `/reports?${periodQuery(p)}`;
	const summary = salesSummary(db, period);

	let changeText: string | null = null;
	const cmp = comparison(period, today);
	if (cmp && period.kind !== 'range') {
		const now = cmp.current.to === period.to ? summary : salesSummary(db, cmp.current);
		const before = salesSummary(db, cmp.previous);
		const c = change(Math.round(now.grossProfitCents), Math.round(before.grossProfitCents));
		const arrow = c.dir === 'up' ? '▲ ' : c.dir === 'down' ? '▼ ' : '';
		changeText =
			c.dir === 'same'
				? `no change ${VS[period.kind]}`
				: `${arrow}${money(Math.abs(c.cents))} ${VS[period.kind]}`;
	}

	const channelText =
		[
			['events', summary.eventsCents],
			['orders', summary.ordersCents],
			['other', summary.otherCents]
		]
			.filter(([, cents]) => cents !== 0)
			.map(([name, cents]) => `${name} ${money(cents as number)}`)
			.join(' · ') || null;

	// One bar per bucket, summing the business days that fall inside it (a month, in the year view).
	const bars =
		period.kind === 'day'
			? []
			: buckets(period).map((b) => {
					let salesCents = 0;
					let cogsCents = 0;
					for (const [ymd, d] of summary.byDay) {
						if (ymd < b.from || ymd > b.to) continue;
						salesCents += d.salesCents;
						cogsCents += d.cogsCents;
					}
					const costCents = Math.round(cogsCents);
					const profitCents = Math.round(salesCents - cogsCents);
					const daily = b.from === b.to;
					return {
						key: b.key,
						label: b.label,
						href: `/reports?p=${daily ? 'day' : 'month'}&d=${b.key}`,
						costCents,
						profitCents,
						salesCents,
						daily,
						readout: `${b.label}: sales ${money(salesCents)} · cost ${money(costCents)} · gross profit ${money(profitCents)}`
					};
				});

	// The direct label sits on the bar with the most sales, naming the event when that day had exactly one.
	let directLabel: { key: string; text: string } | undefined;
	const best = bars.reduce<(typeof bars)[number] | null>(
		(a, b) => (b.salesCents > (a?.salesCents ?? 0) ? b : a),
		null
	);
	if (best) {
		const events = best.daily ? dayRows(db, best.key).filter((r) => r.kind === 'event') : [];
		const profit = money(best.profitCents);
		directLabel = {
			key: best.key,
			text: events.length === 1 ? `${events[0].label} · ${profit}` : profit
		};
	}

	const cash = cashFlow(db, period);

	return {
		period,
		today,
		prevHref: hrefFor(shiftPeriod(period, -1)),
		nextHref: hrefFor(shiftPeriod(period, 1)),
		currency,
		grossProfitText: money(summary.grossProfitCents),
		marginText: summary.marginPct === null ? null : `${summary.marginPct}% margin`,
		changeText,
		salesText: money(summary.salesCents),
		channelText,
		cogsText: money(summary.cogsCents),
		hasSales: summary.salesCents !== 0,
		costsMissing:
			summary.costsMissing.saleIds.length > 0 || summary.costsMissing.orderIds.length > 0,
		costsMissingHref: `/reports/products?${q}`,
		bars: bars.map(({ key, label, href, costCents, profitCents, readout }) => ({
			key,
			label,
			href,
			costCents,
			profitCents,
			readout
		})),
		// Year views (and long ranges) have a bar per month.
		byMonth: bars.length > 0 && !bars[0].daily,
		directLabel,
		dayRows:
			period.kind === 'day'
				? dayRows(db, period.from).map((r) => ({
						key: r.id ?? r.kind,
						label: r.label,
						href: r.href,
						salesText: money(r.salesCents),
						cogsText: money(r.cogsCents),
						grossProfitText: money(r.salesCents - r.cogsCents),
						costsMissing: r.costsMissing
					}))
				: [],
		cash: {
			incomeText: money(cash.incomeCents),
			expensesText: money(cash.expensesCents),
			netText: money(cash.netCents),
			categories: cash.byCategory.map((c) => ({
				label: c.name,
				cents: c.cents,
				href: `/reports/expenses?cat=${c.categoryId}&${q}`,
				amountText: money(c.cents)
			}))
		},
		topSellers: productSales(db, period)
			.slice(0, TOP_SELLERS)
			.map((p) => ({
				productId: p.productId,
				name: p.name,
				sold: p.sold,
				salesText: money(p.salesCents),
				grossProfitText: money(p.grossProfitCents),
				costsMissing: p.costsMissing
			})),
		allProductsHref: `/reports/products?${q}`,
		links: [
			['Events', 'events'],
			['Orders', 'orders'],
			['Products', 'products'],
			['Giveaways & waste', 'waste'],
			['Inventory value', 'inventory'],
			['Tax', 'tax'],
			['Export CSV', 'export']
		].map(([label, path]) => ({ label, href: `/reports/${path}?${q}` }))
	};
};
