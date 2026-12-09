import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod, type Period } from '../../../../lib/report-period';
import { wasteSummary } from '../../../../lib/core/reports/waste';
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
		const hrefFor = (p: Period) => `/reports/waste?${periodQuery(p)}`;
		const w = await wasteSummary(db, period);
		const total = (t: { costCents: number; retailCents: number; qty: number }) => ({
			qty: t.qty,
			costText: money(t.costCents),
			retailText: money(t.retailCents)
		});

		return {
			period,
			today,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: `/reports/export/waste?${periodQuery(period)}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			givenAway: total(w.givenAway),
			tossed: total(w.tossed),
			byProduct: w.byProduct.map((p) => ({
				id: p.productId,
				href: `/products/${p.productId}`,
				name: p.name,
				givenQty: p.givenQty,
				tossedQty: p.tossedQty,
				costText: money(p.costCents),
				retailText: money(p.retailCents)
			})),
			byEvent: w.byEvent.map((e) => ({
				id: e.eventId ?? 'none',
				href: e.eventId ? `/events/${e.eventId}` : null,
				name: e.name,
				costText: money(e.costCents),
				retailText: money(e.retailCents)
			})),
			lotsTossed: w.lotsTossed.map((l) => ({
				id: l.lotId,
				itemName: l.itemName,
				kindText: l.kind === 'tossed' ? 'tossed' : 'given away',
				occurredOn: l.occurredOn,
				costText: money(l.costCents)
			})),
			countAdjustments: {
				rows: w.countAdjustments.rows,
				costText: money(w.countAdjustments.costCents)
			}
		};
	});
