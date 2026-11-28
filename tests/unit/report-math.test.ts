import { describe, expect, it } from 'vitest';
import { change, csvMoney, csvText, marginPct, taxShares } from '../../src/lib/report-math';

describe('marginPct', () => {
	it('rounds to a whole percent', () => expect(marginPct(930_00, 578_00)).toBe(62));
	it('is null when there are no sales', () => expect(marginPct(0, 0)).toBeNull());
	it('can be negative', () => expect(marginPct(100, -50)).toBe(-50));
});

describe('taxShares', () => {
	it('splits tax across two payments', () => {
		const m = taxShares(
			[
				{ id: 'a', amountCents: 5000 },
				{ id: 'b', amountCents: 5700 }
			],
			700,
			10700
		);
		expect(m.get('a')).toBe(327);
		expect(m.get('b')).toBe(373);
	});
	it('adds up to the order tax across three payments', () => {
		const m = taxShares(
			[
				{ id: 'a', amountCents: 3567 },
				{ id: 'b', amountCents: 3567 },
				{ id: 'c', amountCents: 3566 }
			],
			700,
			10700
		);
		expect([...m.values()].reduce((s, n) => s + n, 0)).toBe(700);
	});
	it('gives a refund a negative share', () => {
		const m = taxShares(
			[
				{ id: 'p', amountCents: 10700 },
				{ id: 'r', amountCents: -1070 }
			],
			700,
			10700
		);
		expect(m.get('p')).toBe(700);
		expect(m.get('r')).toBe(-70);
	});
	it('is all zero with no tax or no total', () => {
		expect(taxShares([{ id: 'a', amountCents: 500 }], 0, 500).get('a')).toBe(0);
		expect(taxShares([{ id: 'a', amountCents: 500 }], 50, 0).get('a')).toBe(0);
	});
});

describe('change', () => {
	it('reports up', () => expect(change(578_00, 438_00)).toEqual({ cents: 14_000, dir: 'up' }));
	it('reports down', () => expect(change(1, 4)).toEqual({ cents: -3, dir: 'down' }));
	it('reports same', () => expect(change(5, 5).dir).toBe('same'));
});

describe('csv', () => {
	it('quotes, doubles quotes, blanks null, uses CRLF', () => {
		expect(
			csvText(
				['a', 'b'],
				[
					['x,y', 'say "hi"'],
					[null, 3]
				]
			)
		).toBe('a,b\r\n"x,y","say ""hi"""\r\n,3\r\n');
	});
	it('quotes fields with line breaks', () => {
		expect(csvText(['a'], [['l1\nl2']])).toBe('a\r\n"l1\nl2"\r\n');
	});
	it('formats money', () => {
		expect(csvMoney(1234.5)).toBe('12.35');
		expect(csvMoney(-500)).toBe('-5.00');
	});
});
