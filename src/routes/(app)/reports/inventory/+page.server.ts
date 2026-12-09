import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery } from '../../../../lib/report-period';
import { inventoryValue } from '../../../../lib/core/reports/inventory';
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
		// The report ignores the period; it is only carried so the back link returns to the same one.
		const period = parsePeriod(url.searchParams, today);
		const v = await inventoryValue(db);

		return {
			today,
			backHref: `/reports?${periodQuery(period)}`,
			exportHref: '/reports/export',
			totalText: money(v.totalCents),
			groups: v.groups.map((g) => ({
				label: g.label,
				totalText: money(g.totalCents),
				rows: g.rows.map((r) => ({
					id: r.id,
					name: r.name,
					qtyText: r.qtyText,
					valueText: money(r.valueCents),
					href: r.href,
					unpriced: r.unpriced ?? false
				}))
			}))
		};
	});
