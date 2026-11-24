import { formatMoney } from '../../src/lib/money';
import { businessDate, monthLabel } from '../../src/lib/dates';

describe('formatMoney', () => {
	it('formats integer cents', () => {
		expect(formatMoney(84200, 'USD', 'en-US')).toBe('$842.00');
		expect(formatMoney(5, 'USD', 'en-US')).toBe('$0.05');
		expect(formatMoney(-2510, 'USD', 'en-US')).toBe('-$25.10');
	});
	it('rejects non-integer cents', () => {
		expect(() => formatMoney(1.5, 'USD')).toThrow(RangeError);
	});
});

describe('dates', () => {
	it('computes the business date in the given timezone', () => {
		expect(businessDate(new Date('2026-12-01T03:00:00Z'), 'America/Chicago')).toEqual({
			year: 2026,
			month: 11,
			day: 30
		});
	});
	it('labels the month in the given timezone', () => {
		expect(monthLabel(new Date('2026-12-01T03:00:00Z'), 'America/Chicago', 'en-US')).toBe(
			'November 2026'
		);
		expect(monthLabel(new Date('2026-12-01T03:00:00Z'), 'UTC', 'en-US')).toBe('December 2026');
	});
});
