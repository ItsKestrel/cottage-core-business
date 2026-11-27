import { discountText, parseDiscountText } from '../../src/lib/discount-text';

describe('parseDiscountText', () => {
	it('reads percents', () => {
		expect(parseDiscountText('10%')).toEqual({ kind: 'percent', bps: 1000 });
		expect(parseDiscountText(' 7.25 % ')).toEqual({ kind: 'percent', bps: 725 });
	});
	it('reads amounts', () => {
		expect(parseDiscountText('$2.00')).toEqual({ kind: 'amount', cents: 200 });
		expect(parseDiscountText('2')).toEqual({ kind: 'amount', cents: 200 });
		expect(parseDiscountText('.5')).toEqual({ kind: 'amount', cents: 50 });
	});
	it('refuses junk, zero, over 100% and extra decimals', () => {
		for (const t of ['ten', '', '0%', '$0', '101%', '1.234%', '%', '$', '1e2', '-5'])
			expect(parseDiscountText(t), t).toBeNull();
	});
});

describe('discountText', () => {
	it('formats', () => {
		expect(discountText({ kind: 'percent', bps: 1000 })).toBe('10%');
		expect(discountText({ kind: 'percent', bps: 725 })).toBe('7.25%');
		expect(discountText({ kind: 'amount', cents: 200 })).toBe('$2.00');
	});
});
