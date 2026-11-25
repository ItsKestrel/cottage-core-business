import { formatMoney, formatUnitPrice, moneyInput, parseMoney } from '../../src/lib/money';
import { businessDate, monthLabel, relativeTime } from '../../src/lib/dates';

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

describe('relativeTime', () => {
	const now = 1_000_000_000_000;
	const ago = (ms: number) => relativeTime(now - ms, now);
	it('formats elapsed time coarsely', () => {
		expect(ago(0)).toBe('just now');
		expect(ago(59_000)).toBe('just now');
		expect(ago(5 * 60_000)).toBe('5 min ago');
		expect(ago(3 * 3_600_000)).toBe('3 h ago');
		expect(ago(24 * 3_600_000)).toBe('1 day ago');
		expect(ago(2 * 86_400_000)).toBe('2 days ago');
	});
	it('treats future timestamps as just now', () => {
		expect(relativeTime(now + 5000, now)).toBe('just now');
	});
});

describe('formatUnitPrice', () => {
	it('rounds to cents from 10 cents up and keeps sub-cent precision below', () => {
		expect(formatUnitPrice(0.1764, 'USD')).toBe('$0.0018');
		expect(formatUnitPrice(22.05, 'USD')).toBe('$0.22');
		expect(formatUnitPrice(0, 'USD')).toBe('$0.00');
		expect(formatUnitPrice(5, 'USD')).toBe('$0.05');
		expect(formatUnitPrice(80, 'USD')).toBe('$0.80');
		expect(formatUnitPrice(12345.6, 'USD')).toBe('$123.46');
		expect(formatUnitPrice(-12345.6, 'USD')).toBe('-$123.46');
	});
});

describe('moneyInput', () => {
	it('gives cents back as typed text that parses to the same cents', () => {
		for (const [cents, text] of [
			[499, '4.99'],
			[5, '0.05'],
			[1200, '12.00'],
			[0, '0.00'],
			[-150, '-1.50']
		] as const) {
			expect(moneyInput(cents)).toBe(text);
			expect(parseMoney(text, { allowNegative: true })).toBe(cents);
		}
	});
	it('rejects non-integer cents', () => {
		expect(() => moneyInput(1.5)).toThrow(RangeError);
	});
});

describe('parseMoney', () => {
	it('parses the ways people type money', () => {
		expect(parseMoney('4.99')).toBe(499);
		expect(parseMoney('$4.99')).toBe(499);
		expect(parseMoney(' 4. ')).toBe(400);
		expect(parseMoney('.5')).toBe(50);
		expect(parseMoney('12')).toBe(1200);
		expect(parseMoney('0.07')).toBe(7);
	});
	it('returns null for blank input', () => {
		expect(parseMoney('')).toBeNull();
		expect(parseMoney('   ')).toBeNull();
	});
	it('rejects anything that is not money', () => {
		for (const bad of ['4.999', '4,99', 'abc', '1e3']) {
			expect(() => parseMoney(bad)).toThrow(/Enter an amount like 4.99/);
		}
		expect(() => parseMoney('4.999')).toThrow(RangeError);
	});
	it('accepts a minus sign only when allowed', () => {
		expect(() => parseMoney('-1.50')).toThrow(/Enter an amount like 4.99/);
		expect(parseMoney('-1.50', { allowNegative: true })).toBe(-150);
	});
});
