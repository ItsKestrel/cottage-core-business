import { redirect } from '@sveltejs/kit';
import { getDb } from '../../../lib/server/db';
import { listExpenseCategories } from '../../../lib/server/expenses/categories';
import { expenseTotals, listExpenses } from '../../../lib/server/expenses/expenses';
import { categoryChanges, monthlyTotals, priceWatch } from '../../../lib/server/expenses/trends';
import { getSettings } from '../../../lib/server/settings';
import { todayYmd } from '../../../lib/dates';
import { formatMoney } from '../../../lib/money';
import { change } from '../../../lib/report-math';
import {
	comparison,
	parsePeriod,
	periodQuery,
	shiftPeriod,
	type Period
} from '../../../lib/report-period';
import type { PageServerLoad } from './$types';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const TOP_RISES = 5;
const OLD_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const VS: Record<Exclude<Period['kind'], 'range'>, string> = {
	day: 'the day before',
	week: 'last week',
	month: '',
	year: 'last year'
};

const fmt = (ymd: string, opts: Intl.DateTimeFormatOptions) => {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...opts }).format(
		new Date(Date.UTC(y, m - 1, d))
	);
};

export const load: PageServerLoad = async ({ url }) => {
	// An old ?month=YYYY-MM link opens that month on the reports' period params.
	const old = url.searchParams.get('month');
	if (old && OLD_MONTH.test(old)) redirect(303, `/expenses?p=month&d=${old}-01`);

	const db = getDb();
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const today = todayYmd(s?.timezone ?? 'UTC');
	const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

	// The reports default to the week; this screen defaults to the month.
	const params = url.searchParams.get('p')
		? url.searchParams
		: new URLSearchParams(`p=month&d=${today}`);
	const period = parsePeriod(params, today);
	const hrefFor = (p: Period) => `/expenses?${periodQuery(p)}`;
	const q = periodQuery(period);

	const totals = expenseTotals(db, period);
	const cmp = comparison(period, today);
	const rows = listExpenses(db, period);

	// Tile.
	let changeText: string | null = null;
	if (cmp && period.kind !== 'range') {
		const before = expenseTotals(db, cmp.previous).businessCents;
		// The same stretch of the period so far as of the previous one, as the reports compare.
		const sofar = expenseTotals(db, cmp.current).businessCents;
		const vs =
			period.kind === 'month'
				? fmt(shiftPeriod(period, -1).from, { month: 'short' })
				: VS[period.kind];
		const prev = shiftPeriod(period, -1);
		const partial = cmp.previous.to < prev.to;
		if (before === 0 && partial && expenseTotals(db, prev).businessCents > 0) {
			// The previous period had spending, just none by this point in it.
			changeText =
				period.kind === 'month'
					? `Nothing spent by ${fmt(cmp.previous.to, { month: 'short', day: 'numeric' })}`
					: `Nothing spent by this point ${vs}`;
		} else if (before === 0) {
			changeText = `Nothing spent ${period.kind === 'month' ? 'in ' : ''}${vs}`;
		} else {
			const c = change(sofar, before);
			const pct = Math.round((100 * Math.abs(c.cents)) / before);
			changeText =
				c.dir === 'same' ? `no change vs ${vs}` : `${c.dir === 'up' ? '▲' : '▼'} ${pct}% vs ${vs}`;
		}
	}

	// Spent per month: the 12 months ending with the period's last month.
	const fromMonth = period.from.slice(0, 7);
	const toMonth = period.to.slice(0, 7);
	const months = monthlyTotals(db, toMonth).map((m) => ({
		month: m.month,
		label: fmt(`${m.month}-01`, { month: 'short', year: 'numeric' }),
		short: fmt(`${m.month}-01`, { month: 'narrow' }),
		cents: m.cents,
		text: money(m.cents),
		current: m.month >= fromMonth && m.month <= toMonth
	}));

	// By category, set against the previous period (nothing to set against for a custom range).
	const changes = categoryChanges(db, period, cmp ? cmp.previous : null);
	const categories = changes
		.sort((a, b) => b.cents - a.cents)
		.map((c) => ({
			label: c.name,
			cents: c.cents,
			href: `/expenses?${q}&cat=${encodeURIComponent(c.categoryId)}`,
			amountText: money(c.cents),
			note: !cmp
				? undefined
				: c.trend === 'new'
					? { text: 'new', trend: 'new' as const }
					: c.trend === 'same'
						? { text: '—', trend: 'same' as const }
						: {
								text: `${c.trend === 'up' ? '▲' : '▼'}${Math.abs(c.pct ?? 0)}%`,
								trend: c.trend
							}
		}));

	const allRises = priceWatch(db, period).map((r) => ({
		...r,
		nowText: `${money(r.centsPerUnit)}/${r.unit}`,
		wasText: `was ${money(r.previousCentsPerUnit)}`,
		pctText: `▲ ${r.pct}%`
	}));
	const rises = allRises.slice(0, TOP_RISES);

	// The list: search and category change only this.
	const text = (url.searchParams.get('q') ?? '').trim();
	const cat = url.searchParams.get('cat') ?? '';
	const shown =
		text || cat ? listExpenses(db, { ...period, q: text, categoryId: cat || undefined }) : rows;
	type DayRow = {
		id: string;
		payeeName: string;
		categoryText: string;
		itemCount: string;
		hasReceipt: boolean;
		amountText: string;
		ofText: string | null;
	};
	const days: { date: string; label: string; rows: DayRow[] }[] = [];
	for (const r of shown) {
		let day = days[days.length - 1];
		if (!day || day.date !== r.spentOn) {
			day = {
				date: r.spentOn,
				label: fmt(r.spentOn, { weekday: 'short', month: 'short', day: 'numeric' }).replace(
					',',
					''
				),
				rows: []
			};
			days.push(day);
		}
		const amount = r.matchCents ?? r.businessCents;
		day.rows.push({
			id: r.id,
			payeeName: r.payeeName,
			categoryText: r.categoryText,
			itemCount: `${r.itemCount} ${r.itemCount === 1 ? 'item' : 'items'}`,
			hasReceipt: r.hasReceipt,
			amountText: money(amount),
			ofText:
				r.matchCents !== null && r.matchCents !== r.businessCents
					? `of ${money(r.businessCents)}`
					: null
		});
	}

	return {
		period,
		today,
		prevHref: hrefFor(shiftPeriod(period, -1)),
		nextHref: hrefFor(shiftPeriod(period, 1)),
		extra: undefined as string | undefined,
		totalText: money(totals.businessCents),
		count: rows.length,
		changeText,
		months,
		categories,
		rises,
		allRises,
		days,
		categoryOptions: listExpenseCategories(db, { includeArchived: true }).map((c) => ({
			id: c.id,
			name: c.name
		})),
		q: text,
		cat,
		reportHref: `/reports?${q}`
	};
};
