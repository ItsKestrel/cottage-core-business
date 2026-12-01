import { changeText } from '../../src/lib/change-text';
import { parsePeriod } from '../../src/lib/report-period';

const period = (p: string, d: string) =>
	parsePeriod(new URLSearchParams(`p=${p}&d=${d}`), '2026-12-01');
const nov = period('month', '2026-11-01');
const none = 'No sales';

it('gives a percentage when the previous stretch had sales', () => {
	const o = { period: nov, today: '2026-12-05', previous: 100, wholePrevious: 100, none };
	expect(changeText({ ...o, current: 110 })).toBe('▲ 10% vs Oct');
	expect(changeText({ ...o, current: 90 })).toBe('▼ 10% vs Oct');
	expect(changeText({ ...o, current: 100 })).toBe('no change vs Oct');
});

it('says when the previous period had nothing', () => {
	expect(
		changeText({
			period: nov,
			today: '2026-12-05',
			current: 110,
			previous: 0,
			wholePrevious: 0,
			none
		})
	).toBe('No sales in Oct');
	expect(
		changeText({
			period: period('week', '2026-11-23'),
			today: '2026-12-05',
			current: 110,
			previous: 0,
			wholePrevious: 0,
			none: 'Nothing spent'
		})
	).toBe('Nothing spent last week');
});

it('says when the previous period had nothing by this point', () => {
	expect(
		changeText({
			period: period('month', '2026-12-01'),
			today: '2026-12-01',
			current: 110,
			previous: 0,
			wholePrevious: 500,
			none
		})
	).toBe('No sales by Nov 1');
	expect(
		changeText({
			period: period('week', '2026-12-02'),
			today: '2026-12-02',
			current: 110,
			previous: 0,
			wholePrevious: 500,
			none
		})
	).toBe('No sales by this point last week');
});

it('names the day and year comparisons', () => {
	const o = { today: '2026-12-05', current: 200, previous: 100, wholePrevious: 100, none };
	expect(changeText({ ...o, period: period('day', '2026-12-04') })).toBe(
		'▲ 100% vs the day before'
	);
	expect(changeText({ ...o, period: period('year', '2025-01-01') })).toBe('▲ 100% vs last year');
});

it('gives nothing for a custom range or a future period', () => {
	const range = parsePeriod(new URLSearchParams('p=range&from=2026-11-01&to=2026-11-10'), 'x');
	const o = { today: '2026-12-05', current: 1, previous: 1, wholePrevious: 1, none };
	expect(changeText({ ...o, period: range })).toBeNull();
	expect(changeText({ ...o, period: period('month', '2027-01-01') })).toBeNull();
});
