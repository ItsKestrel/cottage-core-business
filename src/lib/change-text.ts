import { change } from './report-math';
import { comparison, shiftPeriod, type Period } from './report-period';

const VS: Record<Exclude<Period['kind'], 'range'>, string> = {
	day: 'the day before',
	week: 'last week',
	month: '',
	year: 'last year'
};

const fmt = (ymd: string, opts: Intl.DateTimeFormatOptions) => {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(
		new Date(Date.UTC(y, m - 1, d))
	);
};

/**
 * A tile's change line against the previous period, compared as of the same point in it:
 * "▲ 10% vs Oct", "no change vs last week", "No sales in Oct", "No sales by Nov 1".
 * `previous` is the matching stretch of the previous period and `wholePrevious` all of it.
 * Null for a custom range, or a period that hasn't started.
 */
export function changeText(o: {
	period: Period;
	today: string;
	current: number;
	previous: number;
	wholePrevious: number;
	none: string;
}): string | null {
	const { period, none } = o;
	if (period.kind === 'range') return null;
	const cmp = comparison(period, o.today);
	if (!cmp) return null;
	const isMonth = period.kind === 'month';
	const vs = isMonth ? fmt(shiftPeriod(period, -1).from, { month: 'short' }) : VS[period.kind];
	if (o.previous === 0) {
		if (o.wholePrevious > 0) {
			// The previous period had some, just none by this point in it.
			return isMonth
				? `${none} by ${fmt(cmp.previous.to, { month: 'short', day: 'numeric' })}`
				: `${none} by this point ${vs}`;
		}
		return isMonth ? `${none} in ${vs}` : `${none} ${vs}`;
	}
	const c = change(o.current, o.previous);
	// A negative stretch (refunds only) still gives a positive percentage.
	const pct = Math.round((100 * Math.abs(c.cents)) / Math.abs(o.previous));
	return c.dir === 'same' ? `no change vs ${vs}` : `${c.dir === 'up' ? '▲' : '▼'} ${pct}% vs ${vs}`;
}
