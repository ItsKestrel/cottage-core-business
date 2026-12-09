import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod } from '../../../../lib/report-period';
import { eventsInRange } from '../../../../lib/core/reports/events';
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
		return {
			period,
			today,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: `/reports/export?${periodQuery(period)}`,
			prevHref: `/reports/events?${periodQuery(shiftPeriod(period, -1))}`,
			nextHref: `/reports/events?${periodQuery(shiftPeriod(period, 1))}`,
			events: (await eventsInRange(db, period)).map((e) => ({
				id: e.eventId,
				href: `/events/${e.eventId}`,
				name: e.name,
				date: e.date,
				salesText: money(e.salesCents),
				costText: money(e.cogsCents),
				wasteText: money(e.giveawayCostCents + e.tossedCostCents),
				suppliesText: money(e.suppliesCostCents),
				expensesText: money(e.otherExpensesCents + (e.boothFee.recorded ? e.boothFee.cents : 0)),
				profitText: money(e.profitCents),
				costsMissing: e.costsMissing
			}))
		};
	});
