// Report periods. All dates are YYYY-MM-DD calendar dates; arithmetic is done at UTC midnight
// so no time zone is involved.

export type PeriodKind = 'day' | 'week' | 'month' | 'year' | 'range';
export type Range = { from: string; to: string };
export type Period = Range & { kind: PeriodKind; label: string };
export type Bucket = Range & { key: string; label: string };

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;
const MAX_DAILY_BUCKETS = 62;

function toMs(ymd: string): number {
	const [y, m, d] = ymd.split('-').map(Number);
	return Date.UTC(y, m - 1, d);
}

function fromMs(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

function isYmd(s: string | null): s is string {
	return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromMs(toMs(s)) === s;
}

function daysBetween(a: string, b: string): number {
	return Math.round((toMs(b) - toMs(a)) / DAY_MS);
}

function monthStart(ymd: string, offsetMonths = 0): string {
	const [y, m] = ymd.split('-').map(Number);
	return fromMs(Date.UTC(y, m - 1 + offsetMonths, 1));
}

function monthEnd(ymd: string): string {
	return addDays(monthStart(ymd, 1), -1);
}

function fmt(ymd: string, opts: Intl.DateTimeFormatOptions): string {
	return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(toMs(ymd)));
}

export function addDays(ymd: string, n: number): string {
	return fromMs(toMs(ymd) + n * DAY_MS);
}

/** The Monday on or before ymd. */
export function weekStart(ymd: string): string {
	const dow = new Date(toMs(ymd)).getUTCDay(); // 0 = Sunday
	return addDays(ymd, -((dow + 6) % 7));
}

function rangeLabel(from: string, to: string, alwaysYear: boolean): string {
	const sameYear = from.slice(0, 4) === to.slice(0, 4);
	const md = { month: 'short', day: 'numeric' } as const;
	const mdy = { ...md, year: 'numeric' } as const;
	if (from === to) return fmt(from, mdy);
	if (!sameYear) return `${fmt(from, mdy)} – ${fmt(to, mdy)}`;
	const tail = alwaysYear ? mdy : md;
	if (from.slice(0, 7) === to.slice(0, 7))
		return `${fmt(from, md)} – ${fmt(to, { day: 'numeric', ...(alwaysYear ? { year: 'numeric' } : {}) })}`;
	return `${fmt(from, md)} – ${fmt(to, tail)}`;
}

function make(kind: PeriodKind, from: string, to: string): Period {
	let label: string;
	if (kind === 'day') label = fmt(from, { weekday: 'short', month: 'short', day: 'numeric' });
	else if (kind === 'week') label = rangeLabel(from, to, false);
	else if (kind === 'month') label = fmt(from, { month: 'long', year: 'numeric' });
	else if (kind === 'year') label = from.slice(0, 4);
	else label = rangeLabel(from, to, true);
	return { kind, from, to, label };
}

function around(kind: Exclude<PeriodKind, 'range'>, d: string): Period {
	if (kind === 'day') return make(kind, d, d);
	if (kind === 'week') {
		const from = weekStart(d);
		return make(kind, from, addDays(from, 6));
	}
	if (kind === 'month') return make(kind, monthStart(d), monthEnd(d));
	const y = d.slice(0, 4);
	return make(kind, `${y}-01-01`, `${y}-12-31`);
}

export function parsePeriod(q: URLSearchParams, today: string): Period {
	const kind = q.get('p');
	const d = q.get('d');
	if (kind === 'day' || kind === 'week' || kind === 'month' || kind === 'year') {
		if (isYmd(d)) return around(kind, d);
	} else if (kind === 'range') {
		const a = q.get('from');
		const b = q.get('to');
		if (isYmd(a) && isYmd(b)) {
			const from = a <= b ? a : b;
			let to = a <= b ? b : a;
			if (daysBetween(from, to) > MAX_RANGE_DAYS - 1) to = addDays(from, MAX_RANGE_DAYS - 1);
			return make('range', from, to);
		}
	}
	return around('week', today);
}

export function shiftPeriod(p: Period, dir: -1 | 1): Period {
	switch (p.kind) {
		case 'day':
			return around('day', addDays(p.from, dir));
		case 'week':
			return around('week', addDays(p.from, 7 * dir));
		case 'month':
			return around('month', monthStart(p.from, dir));
		case 'year':
			return around('year', `${Number(p.from.slice(0, 4)) + dir}-01-01`);
		default: {
			const n = daysBetween(p.from, p.to) + 1;
			return make('range', addDays(p.from, n * dir), addDays(p.to, n * dir));
		}
	}
}

export function comparison(p: Period, today: string): { current: Range; previous: Range } | null {
	if (p.kind === 'range' || today < p.from) return null;
	const prev = shiftPeriod(p, -1);
	if (today > p.to) {
		return { current: { from: p.from, to: p.to }, previous: { from: prev.from, to: prev.to } };
	}
	const prevTo = addDays(prev.from, daysBetween(p.from, today));
	return {
		current: { from: p.from, to: today },
		previous: { from: prev.from, to: prevTo < prev.to ? prevTo : prev.to }
	};
}

export function buckets(p: Period): Bucket[] {
	const out: Bucket[] = [];
	const daily = (label: (ymd: string) => string) => {
		for (let d = p.from; d <= p.to; d = addDays(d, 1)) {
			out.push({ key: d, from: d, to: d, label: label(d) });
		}
	};
	const monthly = (label: (ymd: string) => string) => {
		for (let s = p.from; s <= p.to; s = monthStart(s, 1)) {
			const e = monthEnd(s);
			out.push({ key: s, from: s, to: e < p.to ? e : p.to, label: label(s) });
		}
	};
	if (p.kind === 'week') daily((d) => fmt(d, { weekday: 'short' }));
	else if (p.kind === 'month') daily((d) => String(Number(d.slice(8))));
	else if (p.kind === 'year') monthly((d) => fmt(d, { month: 'short' }));
	else if (p.kind === 'range') {
		if (daysBetween(p.from, p.to) + 1 <= MAX_DAILY_BUCKETS)
			daily((d) => fmt(d, { month: 'short', day: 'numeric' }));
		else {
			const multiYear = p.from.slice(0, 4) !== p.to.slice(0, 4);
			monthly((d) => fmt(d, multiYear ? { month: 'short', year: 'numeric' } : { month: 'short' }));
		}
	}
	return out;
}

export function periodQuery(p: Period): string {
	return p.kind === 'range' ? `p=range&from=${p.from}&to=${p.to}` : `p=${p.kind}&d=${p.from}`;
}

export function containsToday(p: Period, today: string): boolean {
	return p.from <= today && today <= p.to;
}
