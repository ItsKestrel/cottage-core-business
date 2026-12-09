import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod, type Period } from '../../../../lib/report-period';
import { productSales } from '../../../../lib/core/reports/products';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const SORTS = ['profit', 'units', 'sales'] as const;
type Sort = (typeof SORTS)[number];

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const today = todayYmd(s?.timezone ?? 'UTC');
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

		const raw = url.searchParams.get('sort');
		const sort: Sort = SORTS.find((x) => x === raw) ?? 'profit';
		const period = parsePeriod(url.searchParams, today);
		const hrefFor = (p: Period, sortBy: Sort = sort) =>
			`/reports/products?${periodQuery(p)}&sort=${sortBy}`;

		return {
			period,
			today,
			sort,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: `/reports/export?${periodQuery(period)}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			// The switch and range form add their own period, so only the sort rides along.
			extra: `sort=${sort}`,
			sortHrefs: {
				units: hrefFor(period, 'units'),
				sales: hrefFor(period, 'sales'),
				profit: hrefFor(period, 'profit')
			},
			products: (await productSales(db, period, sort)).map((p) => ({
				id: p.productId,
				href: `/products/${p.productId}`,
				name: p.name,
				sold: p.sold,
				salesText: money(p.salesCents),
				cogsText: money(p.cogsCents),
				profitText: money(p.grossProfitCents),
				marginText: p.marginPct === null ? '—' : `${p.marginPct}%`,
				costsMissing: p.costsMissing
			}))
		};
	});
