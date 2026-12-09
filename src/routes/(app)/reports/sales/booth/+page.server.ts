import { getDb } from '../../../../../lib/server/db';
import { getSettings } from '../../../../../lib/core/settings';
import { todayYmd } from '../../../../../lib/dates';
import { formatMoney } from '../../../../../lib/money';
import { changeText } from '../../../../../lib/change-text';
import {
	comparison,
	parsePeriod,
	periodQuery,
	shiftPeriod
} from '../../../../../lib/report-period';
import { channelSummary, type ChannelFigures } from '../../../../../lib/core/reports/channels';
import { boothList, boothTrends } from '../../../../../lib/core/reports/booth';
import { fail } from '@sveltejs/kit';
import { ValidationError } from '../../../../../lib/core/errors';
import { AMOUNT_ERROR, correctTill } from '../../../../../lib/core/selling/till';
import { tillAmounts, tillView } from '../../../../../lib/core/selling/till-view';
import type { Actions, PageServerLoad } from './$types';
import { runExclusive } from '../../../../../lib/core/db/lock';

// Fixed locale so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const LIMIT = 500;
const BASE = '/reports/sales/booth';

type Figures = Pick<ChannelFigures, 'salesCents' | 'count'>;

/** "12a", "10a", "12p", "1p": the chart's hour labels. */
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;

const dayHeading = (ymd: string) => {
	const d = new Date(`${ymd}T12:00:00Z`);
	const part = (o: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...o }).format(d);
	return `${part({ weekday: 'short' })} ${part({ month: 'short' })} ${part({ day: 'numeric' })}`;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const today = todayYmd(s?.timezone ?? 'UTC');
		const money = (cents: number) => formatMoney(Math.round(cents), currency, LOCALE);

		const period = parsePeriod(url.searchParams, today);
		const q = periodQuery(period);
		const filter = {
			q: (url.searchParams.get('q') ?? '').trim(),
			pay: url.searchParams.get('pay') ?? '',
			event: url.searchParams.get('event') ?? ''
		};
		const filterQuery = (f: typeof filter) => {
			const p = new URLSearchParams();
			if (f.q) p.set('q', f.q);
			if (f.pay) p.set('pay', f.pay);
			if (f.event) p.set('event', f.event);
			return p.toString();
		};
		const extra = filterQuery(filter);
		const withFilters = (query: string, f = filter) => {
			const e = filterQuery(f);
			return `${BASE}?${query}${e ? `&${e}` : ''}`;
		};
		const hrefFor = (p: typeof period) => withFilters(periodQuery(p));

		const booth = (await channelSummary(db, period)).booth;
		const average = (f: Figures) => (f.count === 0 ? null : Math.round(f.salesCents / f.count));
		const averageText = (f: Figures) => {
			const a = average(f);
			return a === null ? '—' : money(a);
		};

		// Change lines: the period so far against the same stretch of the previous one.
		const cmp = comparison(period, today);
		let salesChange: string | null = null;
		let countChange: string | null = null;
		let averageChange: string | null = null;
		if (cmp) {
			const now =
				cmp.current.to === period.to ? booth : (await channelSummary(db, cmp.current)).booth;
			const before = (await channelSummary(db, cmp.previous)).booth;
			const whole = (await channelSummary(db, shiftPeriod(period, -1))).booth;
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

		const trends = await boothTrends(db, period);
		const list = await boothList(db, period, filter, LIMIT);
		const hasFilter = extra !== '';

		return {
			period,
			today,
			currency,
			extra,
			backHref: `/reports/sales?${q}`,
			csvHref: `/reports/export/sales?${q}`,
			prevHref: hrefFor(shiftPeriod(period, -1)),
			nextHref: hrefFor(shiftPeriod(period, 1)),
			tiles: [
				{ label: 'Booth sales', value: money(booth.salesCents), sub: salesChange },
				{ label: 'Number of sales', value: String(booth.count), sub: countChange },
				{ label: 'Average sale', value: averageText(booth), sub: averageChange }
			],
			summaryLine: `${plural(booth.count, 'sale')} · avg ${averageText(booth)}`,
			hours: trends.byHour.map((h) => ({
				hour: h.hour,
				label: hourLabel(h.hour),
				salesCents: h.salesCents,
				count: h.count,
				readout: `${h.hour % 12 === 0 ? 12 : h.hour % 12} ${h.hour < 12 ? 'AM' : 'PM'}: ${money(h.salesCents)} · ${plural(h.count, 'sale')}`
			})),
			payments: trends.byPayment.map((p) => ({
				label: p.label,
				cents: p.salesCents,
				href: withFilters(q, { ...filter, pay: p.label }),
				amountText: money(p.salesCents)
			})),
			events: trends.byEvent.map((e) => ({
				label: e.dates > 1 ? `${e.name} ×${e.dates}` : e.name,
				cents: e.salesCents,
				href:
					e.eventIds.length === 0
						? withFilters(q, { ...filter, event: 'none' })
						: e.eventIds.length === 1
							? `/events/${e.eventIds[0]}`
							: `/reports/events?${q}`,
				amountText: money(e.salesCents)
			})),
			// The form posts to the same page, so it carries the period itself.
			periodFields: [...new URLSearchParams(q)].map(([name, value]) => ({ name, value })),
			filter,
			paymentOptions: list.payments,
			eventOptions: list.events,
			clears: [
				...(filter.q
					? [{ label: `“${filter.q}”`, href: withFilters(q, { ...filter, q: '' }) }]
					: []),
				...(filter.pay
					? [{ label: filter.pay, href: withFilters(q, { ...filter, pay: '' }) }]
					: []),
				...(filter.event
					? [
							{
								label:
									filter.event === 'none'
										? 'No event'
										: (list.events.find((e) => e.id === filter.event)?.name ?? 'Event'),
								href: withFilters(q, { ...filter, event: '' })
							}
						]
					: [])
			],
			days: list.days.map((d) => ({
				ymd: d.ymd,
				heading: `${dayHeading(d.ymd)} · ${d.eventNames.length ? d.eventNames.join(', ') : 'No event'}`,
				summary: `${plural(d.count, 'sale')} · ${money(d.takenCents)}`,
				sales: d.sales.map((x) => ({
					id: x.id,
					href: `${BASE}/${x.id}?${q}${extra ? `&${extra}` : ''}`,
					time: x.time,
					items: x.items,
					paymentLabel: x.paymentLabel,
					totalText: money(x.totalCents),
					voided: x.voided
				}))
			})),
			// A day's till when selling with no event; events' tills are on their own pages.
			till:
				period.kind === 'day'
					? {
							title: 'Till (no event)',
							day: period.from,
							...(await tillView(db, null, period.from, money))
						}
					: null,
			emptyText:
				list.days.length > 0
					? null
					: hasFilter
						? 'No sales match'
						: 'No booth sales in this period',
			truncatedText: list.truncated
				? `Showing the newest ${LIMIT}. Narrow the period to see more.`
				: null
		};
	});

export const actions: Actions = {
	till: async ({ request, locals }) => {
		const data = await request.formData();
		return runExclusive(async () => {
			const day = String(data.get('day') ?? '');
			const amounts = tillAmounts(data);
			if (!amounts) return fail(400, { tillError: AMOUNT_ERROR });
			try {
				await correctTill(getDb(), {
					eventId: null,
					day,
					...amounts,
					userId: locals.user?.id ?? null,
					now: Date.now()
				});
			} catch (err) {
				if (err instanceof ValidationError)
					return fail(400, { tillError: Object.values(err.fields)[0] ?? AMOUNT_ERROR });
				throw err;
			}
			return { tillSaved: true };
		});
	}
};
