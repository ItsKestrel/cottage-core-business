import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod, type Period } from '../../../../lib/report-period';
import { taxSummary } from '../../../../lib/core/reports/tax';
import { salesSummary } from '../../../../lib/core/reports/sales';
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
		const hrefFor = (p: Period) => `/reports/tax?${periodQuery(p)}`;
		const t = await taxSummary(db, period);

		return {
			period,
			today,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: `/reports/export/tax?${periodQuery(period)}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			taxOn: t.taxOn,
			taxText: money(t.taxCents),
			salesText: money(t.salesBeforeTaxCents),
			// Already taken off the sales above; shown so the period's total discount is visible.
			discountText: money((await salesSummary(db, period)).discountCents),
			// Off with nothing collected: the page shows only the off message.
			showOnlyOff: !t.taxOn && t.taxCents === 0,
			bySource: t.bySource.map((b) => ({
				key: b.eventId ?? b.label,
				href: b.eventId ? `/events/${b.eventId}` : null,
				label: b.label,
				taxText: money(b.taxCents),
				salesText: money(b.salesBeforeTaxCents)
			}))
		};
	});
