import { describe, expect, it } from 'vitest';
import {
	addDays,
	buckets,
	comparison,
	containsToday,
	parsePeriod,
	periodQuery,
	shiftPeriod,
	weekStart
} from '../../src/lib/report-period';

const q = (s: string) => new URLSearchParams(s);
const TODAY = '2026-11-28';

describe('parsePeriod', () => {
	it('defaults to the week containing today', () => {
		expect(parsePeriod(q(''), TODAY)).toEqual({
			kind: 'week',
			from: '2026-11-23',
			to: '2026-11-29',
			label: 'Nov 23 – 29'
		});
	});
	it('falls back to the current week on junk', () => {
		expect(parsePeriod(q('p=bogus'), TODAY).from).toBe('2026-11-23');
		expect(parsePeriod(q('p=month&d=nope'), TODAY).from).toBe('2026-11-23');
		expect(parsePeriod(q('p=month&d=2026-02-31'), TODAY).from).toBe('2026-11-23');
	});
	it('reads day, month and year', () => {
		expect(parsePeriod(q('p=day&d=2026-11-28'), TODAY)).toMatchObject({
			from: '2026-11-28',
			to: '2026-11-28',
			label: 'Sat, Nov 28'
		});
		expect(parsePeriod(q('p=month&d=2026-02-10'), TODAY)).toMatchObject({
			from: '2026-02-01',
			to: '2026-02-28',
			label: 'February 2026'
		});
		expect(parsePeriod(q('p=year&d=2024-06-01'), TODAY)).toMatchObject({
			from: '2024-01-01',
			to: '2024-12-31',
			label: '2024'
		});
	});
	it('labels weeks across months and years', () => {
		expect(parsePeriod(q('p=week&d=2026-12-01'), TODAY).label).toBe('Nov 30 – Dec 6');
		expect(parsePeriod(q('p=week&d=2026-01-01'), TODAY).label).toBe('Dec 29, 2025 – Jan 4, 2026');
	});
	it('swaps a backwards range and labels it', () => {
		expect(parsePeriod(q('p=range&from=2026-11-30&to=2026-11-01'), TODAY)).toMatchObject({
			kind: 'range',
			from: '2026-11-01',
			to: '2026-11-30'
		});
		expect(parsePeriod(q('p=range&from=2026-11-03&to=2026-12-09'), TODAY).label).toBe(
			'Nov 3 – Dec 9, 2026'
		);
	});
	it('caps a range at 366 days', () => {
		const p = parsePeriod(q('p=range&from=2020-01-01&to=2026-01-01'), TODAY);
		expect(p.from).toBe('2020-01-01');
		expect(p.to).toBe(addDays('2020-01-01', 365));
	});
	it('falls back when a range is missing dates', () => {
		expect(parsePeriod(q('p=range&from=2026-11-03'), TODAY).kind).toBe('week');
	});
});

describe('weekStart and addDays', () => {
	it('finds the Monday on or before', () => {
		expect(weekStart('2026-11-29')).toBe('2026-11-23');
		expect(weekStart('2026-11-23')).toBe('2026-11-23');
	});
	it('adds days across month ends', () => {
		expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
	});
});

describe('shiftPeriod', () => {
	it('shifts a week', () => {
		const p = parsePeriod(q('p=week&d=2026-11-25'), TODAY);
		expect(shiftPeriod(p, -1)).toMatchObject({ from: '2026-11-16', to: '2026-11-22' });
		expect(shiftPeriod(p, -1).label).toBe('Nov 16 – 22');
	});
	it('shifts months across a year', () => {
		const p = parsePeriod(q('p=month&d=2026-01-15'), TODAY);
		expect(shiftPeriod(p, -1)).toMatchObject({
			from: '2025-12-01',
			to: '2025-12-31',
			label: 'December 2025'
		});
		expect(shiftPeriod(parsePeriod(q('p=month&d=2026-01-31'), TODAY), 1).to).toBe('2026-02-28');
	});
	it('shifts day, year and range', () => {
		expect(shiftPeriod(parsePeriod(q('p=day&d=2026-03-01'), TODAY), -1).from).toBe('2026-02-28');
		expect(shiftPeriod(parsePeriod(q('p=year&d=2026-03-01'), TODAY), 1).from).toBe('2027-01-01');
		const r = parsePeriod(q('p=range&from=2026-11-01&to=2026-11-10'), TODAY);
		expect(shiftPeriod(r, -1)).toMatchObject({ from: '2026-10-22', to: '2026-10-31' });
	});
});

describe('buckets', () => {
	it('has 7 days for a week over the DST start', () => {
		const b = buckets(parsePeriod(q('p=week&d=2026-03-08'), TODAY));
		expect(b.map((x) => x.key)).toEqual([
			'2026-03-02',
			'2026-03-03',
			'2026-03-04',
			'2026-03-05',
			'2026-03-06',
			'2026-03-07',
			'2026-03-08'
		]);
		expect(b[0].label).toBe('Mon');
		expect(b[6].label).toBe('Sun');
	});
	it('has one per day for a month, 12 for a year, none for a day', () => {
		const m = buckets(parsePeriod(q('p=month&d=2026-02-10'), TODAY));
		expect(m).toHaveLength(28);
		expect(m[0].label).toBe('1');
		const y = buckets(parsePeriod(q('p=year&d=2026-05-01'), TODAY));
		expect(y).toHaveLength(12);
		expect(y[11]).toMatchObject({ label: 'Dec', from: '2026-12-01', to: '2026-12-31' });
		expect(buckets(parsePeriod(q('p=day&d=2026-05-01'), TODAY))).toEqual([]);
	});
	it('buckets a range by day up to 62 days, then by month', () => {
		expect(buckets(parsePeriod(q('p=range&from=2026-01-01&to=2026-03-03'), TODAY))).toHaveLength(
			62
		);
		const b = buckets(parsePeriod(q('p=range&from=2026-01-15&to=2026-04-10'), TODAY));
		expect(b.map((x) => [x.from, x.to])).toEqual([
			['2026-01-15', '2026-01-31'],
			['2026-02-01', '2026-02-28'],
			['2026-03-01', '2026-03-31'],
			['2026-04-01', '2026-04-10']
		]);
	});
});

describe('comparison', () => {
	it('compares a current week to date', () => {
		const p = parsePeriod(q('p=week&d=2026-11-25'), TODAY);
		expect(comparison(p, '2026-11-25')).toEqual({
			current: { from: '2026-11-23', to: '2026-11-25' },
			previous: { from: '2026-11-16', to: '2026-11-18' }
		});
	});
	it('clamps the previous period to its end', () => {
		const p = parsePeriod(q('p=month&d=2026-03-10'), TODAY);
		expect(comparison(p, '2026-03-31')?.previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
	});
	it('compares a finished period with the whole previous one', () => {
		const p = parsePeriod(q('p=month&d=2026-10-10'), TODAY);
		expect(comparison(p, TODAY)).toEqual({
			current: { from: '2026-10-01', to: '2026-10-31' },
			previous: { from: '2026-09-01', to: '2026-09-30' }
		});
	});
	it('is null for a range or a future period', () => {
		expect(
			comparison(parsePeriod(q('p=range&from=2026-11-01&to=2026-11-10'), TODAY), TODAY)
		).toBeNull();
		expect(comparison(parsePeriod(q('p=month&d=2027-01-10'), TODAY), TODAY)).toBeNull();
	});
});

describe('periodQuery and containsToday', () => {
	it('round-trips every kind', () => {
		for (const s of [
			'p=day&d=2026-11-05',
			'p=week&d=2026-11-05',
			'p=month&d=2026-11-05',
			'p=year&d=2026-11-05',
			'p=range&from=2026-10-03&to=2026-11-05'
		]) {
			const p = parsePeriod(q(s), TODAY);
			expect(parsePeriod(q(periodQuery(p)), TODAY)).toEqual(p);
		}
	});
	it('writes the week example', () => {
		expect(periodQuery(parsePeriod(q(''), TODAY))).toBe('p=week&d=2026-11-23');
	});
	it('knows whether it holds today', () => {
		const p = parsePeriod(q(''), TODAY);
		expect(containsToday(p, TODAY)).toBe(true);
		expect(containsToday(p, '2026-11-30')).toBe(false);
	});
});
