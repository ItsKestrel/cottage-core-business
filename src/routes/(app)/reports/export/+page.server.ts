import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { parsePeriod, periodQuery, shiftPeriod, type Period } from '../../../../lib/report-period';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../../lib/core/db/lock';

const KINDS = [
	['sales', 'Sales'],
	['all-sales', 'All sales (booth and orders)'],
	['order-payments', 'Order payments'],
	['orders', 'Orders picked up'],
	['expenses', 'Expenses'],
	['purchases', 'Purchases'],
	['tax', 'Tax collected'],
	['waste', 'Giveaways & waste']
] as const;

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const today = todayYmd((await getSettings(getDb()))?.timezone ?? 'UTC');
		const period = parsePeriod(url.searchParams, today);
		const q = periodQuery(period);
		const hrefFor = (p: Period) => `/reports/export?${periodQuery(p)}`;
		return {
			period,
			today,
			backHref: `/reports?${q}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			downloads: KINDS.map(([kind, label]) => ({
				kind,
				label,
				href: `/reports/export/${kind}?${q}`
			}))
		};
	});
