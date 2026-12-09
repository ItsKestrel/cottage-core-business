import { error } from '@sveltejs/kit';
import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { formatMoney } from '../../../../lib/money';
import { parsePeriod, periodQuery, shiftPeriod, type Period } from '../../../../lib/report-period';
import { categoryDetail } from '../../../../lib/core/reports/cash';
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

		const catId = url.searchParams.get('cat');
		const period = parsePeriod(url.searchParams, today);
		const detail = catId ? await categoryDetail(db, period, catId) : null;
		if (!detail) error(404, 'Category not found');

		const q = periodQuery(period);
		const hrefFor = (p: Period) =>
			`/reports/expenses?cat=${encodeURIComponent(detail.categoryId)}&${periodQuery(p)}`;

		return {
			period,
			today,
			title: `${detail.name} · ${money(detail.totalCents)}`,
			backHref: `/reports?${q}`,
			exportHref: `/reports/export/expenses?${q}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			// The switch and range form add their own period, so only the category rides along.
			extra: `cat=${encodeURIComponent(detail.categoryId)}`,
			items: detail.items.map((i) => ({
				label: i.name,
				cents: i.cents,
				href: i.kind === 'item' ? `/inventory/${i.itemId}` : `/products/${i.itemId}`,
				amountText: [
					money(i.cents),
					i.qtyText,
					`${i.purchases} ${i.purchases === 1 ? 'purchase' : 'purchases'}`
				]
					.filter(Boolean)
					.join(' · ')
			})),
			payees: detail.payees.map((p) => ({
				payee: p.payee,
				totalText: money(p.cents),
				lines: p.lines.map((l) => ({
					href: `/expenses/${l.expenseId}`,
					spentOn: l.spentOn,
					description: l.description,
					amountText: money(l.cents)
				}))
			}))
		};
	});
