import { allocateAdjustment, summarizeExpense } from '../../src/lib/expense-math';

describe('allocateAdjustment', () => {
	it('spreads a discount so shares sum exactly', () => {
		const shares = allocateAdjustment([333, 333, 334], -10);
		expect(shares.reduce((a, b) => a + b, 0)).toBe(-10);
		for (const s of shares) expect([-3, -4]).toContain(s);
	});
	it('splits proportionally', () => {
		expect(allocateAdjustment([1000, 3000], 100)).toEqual([25, 75]);
	});
	it('gives ties to the lower index', () => {
		expect(allocateAdjustment([1, 1, 1], 2)).toEqual([1, 1, 0]);
	});
	it('handles empty and zero', () => {
		expect(allocateAdjustment([], 0)).toEqual([]);
		expect(allocateAdjustment([5, 5], 0)).toEqual([0, 0]);
	});
	it('throws when there is nothing to spread over', () => {
		expect(() => allocateAdjustment([0, 0], 50)).toThrow(RangeError);
	});
});

describe('summarizeExpense', () => {
	it('summarizes a grocery trip with a coupon', () => {
		const s = summarizeExpense(2500, [333, 333, 334], -10);
		expect(s.subtotalCents).toBe(1000);
		expect(s.adjustmentCents).toBe(-10);
		expect(s.businessCents).toBe(990);
		expect(s.personalCents).toBe(1510);
		expect(s.lineTotals.reduce((a, b) => a + b, 0)).toBe(990);
	});
	it('treats an expense with no lines as all business', () => {
		const s = summarizeExpense(1200, [], 0);
		expect(s.businessCents).toBe(1200);
		expect(s.personalCents).toBe(0);
		expect(s.lineTotals).toEqual([]);
	});
});
