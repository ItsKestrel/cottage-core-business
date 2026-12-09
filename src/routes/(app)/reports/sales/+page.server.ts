import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { changeText } from '../../../../lib/change-text';
import { marginPct } from '../../../../lib/report-math';
import {
	buckets,
	comparison,
	parsePeriod,
	periodQuery,
	shiftPeriod
} from '../../../../lib/report-period';
import { channelSummary, type ChannelFigures } from '../../../../lib/core/reports/channels';
import { productSales } from '../../../../lib/core/reports/products';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const TOP_PRODUCTS = 5;

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const today = todayYmd(s?.timezone ?? 'UTC');
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

		const period = parsePeriod(url.searchParams, today);
		const q = periodQuery(period);
		const hrefFor = (p: typeof period) => `/reports/sales?${periodQuery(p)}`;
		const summary = await channelSummary(db, period);
		const { total } = summary;

		const average = (f: Pick<ChannelFigures, 'salesCents' | 'count'>) =>
			f.count === 0 ? null : Math.round(f.salesCents / f.count);
		const averageText = (f: ChannelFigures) => {
			const a = average(f);
			return a === null ? '—' : money(a);
		};

		// Change lines: the period so far against the same stretch of the previous one, as the Expenses tile does.
		const cmp = comparison(period, today);
		let salesChange: string | null = null;
		let countChange: string | null = null;
		let averageChange: string | null = null;
		if (cmp) {
			const now =
				cmp.current.to === period.to ? total : (await channelSummary(db, cmp.current)).total;
			const before = (await channelSummary(db, cmp.previous)).total;
			const whole = (await channelSummary(db, shiftPeriod(period, -1))).total;
			const args = { period, today, none: 'No sales' };
			salesChange = changeText({
				...args,
				current: now.salesCents,
				previous: before.salesCents,
				wholePrevious: whole.salesCents
			});
			countChange = changeText({
				...args,
				current: now.count,
				previous: before.count,
				wholePrevious: whole.count
			});
			const [a, b] = [average(now), average(before)];
			if (a !== null && b !== null && b !== 0) {
				averageChange = changeText({ ...args, current: a, previous: b, wholePrevious: b });
			}
		}
		const margin = marginPct(total.salesCents, total.grossProfitCents);

		const row = (label: string, f: ChannelFigures) => ({
			label,
			salesText: money(f.salesCents),
			countText: String(f.count),
			averageText: averageText(f),
			profitText: money(f.grossProfitCents)
		});

		// One bar per bucket, summing the business days that fall inside it (a month, in the year view).
		const bars =
			period.kind === 'day'
				? []
				: buckets(period).map((b) => {
						let boothCents = 0;
						let ordersCents = 0;
						for (const [ymd, d] of summary.byDay) {
							if (ymd < b.from || ymd > b.to) continue;
							boothCents += d.boothCents;
							ordersCents += d.ordersCents;
						}
						return {
							key: b.key,
							label: b.label,
							href: `/reports/sales?p=${b.from === b.to ? 'day' : 'month'}&d=${b.key}`,
							boothCents,
							ordersCents,
							readout: `${b.label}: booth ${money(boothCents)} · orders ${money(ordersCents)}`
						};
					});

		return {
			period,
			today,
			currency,
			backHref: `/reports?${q}`,
			csvHref: `/reports/export/all-sales?${q}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			tiles: [
				{ label: 'Sales', value: money(total.salesCents), sub: salesChange },
				{ label: 'Number of sales', value: String(total.count), sub: countChange },
				{ label: 'Average sale', value: averageText(total), sub: averageChange },
				{
					label: 'Gross profit',
					value: money(total.grossProfitCents),
					sub: margin === null ? null : `${margin}% of sales`
				}
			],
			costsMissing: summary.costsMissing,
			costsMissingHref: `/reports/products?${q}`,
			bars,
			byMonth: bars.length > 0 && bars[0].href.includes('p=month'),
			hasSales: total.salesCents !== 0 || total.count > 0,
			channels: [
				{ ...row('Booth sales', summary.booth), href: `/reports/sales/booth?${q}` },
				{ ...row('Orders', summary.orders), href: `/reports/orders?${q}` }
			],
			totalRow: row('Total', total),
			topProducts: (await productSales(db, period, 'sales')).slice(0, TOP_PRODUCTS).map((p) => ({
				label: p.name,
				cents: p.salesCents,
				href: `/products/${p.productId}`,
				amountText: money(p.salesCents)
			})),
			allProductsHref: `/reports/products?${q}`
		};
	});
