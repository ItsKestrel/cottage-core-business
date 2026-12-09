import { getDb } from '../../../lib/server/db';
import { calendarEntries, monthEntries, type CalendarEntry } from '../../../lib/core/calendar';
import { getSettings } from '../../../lib/core/settings';
import { todayYmd } from '../../../lib/dates';
import { eventSalesByIds } from '../../../lib/core/reports/events';
import { formatMoney } from '../../../lib/money';
import { isMonth, monthTitle, shiftMonth } from '../../../lib/month-grid';
import { STATUS_TEXT, balanceText, dayText, timeText } from '../../../lib/order-text';
import { withBack } from '../../../lib/back-link';
import { pastEventChoices } from '../../../lib/core/events/past';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string | null): s is string =>
	!!s && DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** "Nov 29". */
const shortDay = (ymd: string) =>
	new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(
		new Date(`${ymd}T12:00:00Z`)
	);

/** Up to two words for a phone's narrow day cell: "#11 Ana", "Holiday". */
function shortLabel(e: CalendarEntry): string {
	const words = e.title.split(' ');
	return words.slice(0, e.kind === 'order' ? 2 : 1).join(' ');
}

type Show = 'all' | 'events' | 'orders';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const today = todayYmd(s?.timezone ?? 'UTC');
		const money = (c: number) => formatMoney(c, s?.currency ?? 'USD', 'en-US');

		const dayParam = url.searchParams.get('day');
		const day = validDay(dayParam) ? dayParam : null;
		const viewParam = url.searchParams.get('view');
		// A day always opens in the list; otherwise null leaves it to the device's remembered view.
		const view = day ? 'list' : viewParam === 'list' || viewParam === 'month' ? viewParam : null;
		const monthParam = url.searchParams.get('month');
		const month = isMonth(monthParam) ? monthParam : (day ?? today).slice(0, 7);

		const showParam = url.searchParams.get('show');
		const show: Show = showParam === 'events' || showParam === 'orders' ? showParam : 'all';
		const shown = (e: CalendarEntry) =>
			show === 'all' || (show === 'events') === (e.kind === 'event');
		// A filtered calendar is where an event's back link returns to.
		const back = (href: string) =>
			show === 'all' ? href : withBack(href, url.pathname + url.search);

		const all = await calendarEntries(db, today);
		const upcoming = all.upcoming.filter(shown);
		const past = all.past.filter(shown);
		const dayEntries = day
			? ((await monthEntries(db, day.slice(0, 7), today)).get(day) ?? []).filter(shown)
			: [];
		// Past events show what they sold; one query for every event row that can appear.
		const sales = await eventSalesByIds(
			db,
			[...past, ...dayEntries].filter((e) => e.kind === 'event' && e.date < today).map((e) => e.id)
		);

		const row = (e: CalendarEntry) => {
			const base = {
				key: `${e.kind}:${e.id}`,
				kind: e.kind,
				date: e.date,
				title: e.title,
				href: e.kind === 'event' ? back(e.href) : e.href
			};
			if (e.kind === 'event') {
				const time = e.time
					? timeText(e.time) + (e.endTime ? `–${timeText(e.endTime)}` : '')
					: null;
				return {
					...base,
					sub: [time, e.location].filter(Boolean).join(' · '),
					status: null,
					statusText: null,
					balanceText: null,
					overdue: false,
					rightText: eventRightText(e),
					rightIsSales: e.date < today
				};
			}
			return {
				...base,
				sub: e.time ? timeText(e.time) : '',
				status: e.status,
				statusText: STATUS_TEXT[e.status],
				balanceText: e.status === 'cancelled' ? null : balanceText(e.balanceCents, money),
				overdue: e.overdue,
				rightText: null,
				rightIsSales: false
			};
		};
		/** A past event's sales, or an upcoming event's booth fee. */
		const eventRightText = (e: Extract<CalendarEntry, { kind: 'event' }>) =>
			e.date < today
				? money(sales.get(e.id) ?? 0)
				: e.boothFeeCents
					? `Booth ${money(e.boothFeeCents)}`
					: null;
		type Row = ReturnType<typeof row>;

		const overdue = upcoming
			.filter((e) => e.kind === 'order' && e.overdue)
			.map((e) => ({ ...row(e), dateText: dayText(e.date) }));
		const days: { date: string; label: string; rows: Row[] }[] = [];
		for (const e of upcoming) {
			if (e.kind === 'order' && e.overdue) continue;
			let g = days.at(-1);
			if (!g || g.date !== e.date) {
				g = {
					date: e.date,
					label: dayText(e.date) + (e.date === today ? ' · Today' : ''),
					rows: []
				};
				days.push(g);
			}
			g.rows.push(row(e));
		}
		type PastRow =
			| (Row & { dateText: string; empty: false })
			| { key: string; date: string; dateText: string; empty: true };
		const pastRows: PastRow[] = past.map((e) => ({
			...row(e),
			dateText: shortDay(e.date),
			empty: false as const
		}));

		if (day) {
			// Everything on the tapped day, even what the capped past list leaves out.
			const onDay = dayEntries;
			const listed = new Set([...upcoming, ...past].map((e) => `${e.kind}:${e.id}`));
			const missing = onDay.filter((e) => !listed.has(`${e.kind}:${e.id}`)).reverse();
			const pastAt = () => {
				const at = pastRows.findIndex((r) => r.date < day);
				return at === -1 ? pastRows.length : at;
			};
			if (onDay.length === 0) {
				// A day with nothing on it still gets a place in the list to open at.
				if (day >= today) {
					const at = days.findIndex((g) => g.date > day);
					const label = dayText(day) + (day === today ? ' · Today' : '');
					days.splice(at === -1 ? days.length : at, 0, { date: day, label, rows: [] });
				} else {
					const empty = {
						key: `empty:${day}`,
						date: day,
						dateText: shortDay(day),
						empty: true as const
					};
					pastRows.splice(pastAt(), 0, empty);
				}
			} else if (missing.length) {
				// Older than the past list reaches (or a cancelled order beyond it): shown in place.
				const rows = missing.map((e) => ({
					...row(e),
					dateText: shortDay(e.date),
					empty: false as const
				}));
				pastRows.splice(pastAt(), 0, ...rows);
			}
		}

		// What an empty upcoming list reads; with past ones listed below, it says "upcoming".
		const noneText =
			show === 'all'
				? 'Nothing coming up.'
				: `No ${pastRows.length ? 'upcoming ' : ''}${show === 'events' ? 'events' : 'orders'}`;

		const grid = [...(await monthEntries(db, month, today))].map(([date, entries]) => ({
			date,
			day: Number(date.slice(8)),
			out: date.slice(0, 7) !== month,
			today: date === today,
			label: dayText(date),
			chips: entries
				.filter(shown)
				.map((e) => ({
					key: `${e.kind}:${e.id}`,
					kind: e.kind,
					title: e.title,
					short: shortLabel(e),
					late: e.kind === 'order' && e.overdue,
					cancelled: e.kind === 'order' && e.status === 'cancelled'
				}))
				// Cancelled orders go last, so they never push a live one out of the day's few chips.
				.sort((a, b) => Number(a.cancelled) - Number(b.cancelled))
		}));

		return {
			today,
			day,
			view,
			show,
			newEventHref: back('/events/new'),
			pastEvents: await pastEventChoices(db, today),
			list: { overdue, days, past: pastRows, noneText },
			month: {
				month,
				title: monthTitle(month),
				prev: shiftMonth(month, -1),
				next: shiftMonth(month, 1),
				thisMonth: today.slice(0, 7),
				weeks: grid.length / 7,
				grid
			}
		};
	});
