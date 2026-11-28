import { describe, expect, it } from 'vitest';
import { gridValues, niceMax } from '../../src/lib/chart-scale';

describe('niceMax', () => {
	it('is 1000 for zero', () => expect(niceMax(0)).toBe(1000));
	it('rounds up to 1, 2, 2.5 or 5 times a power of ten', () => {
		expect(niceMax(64_000)).toBe(100_000);
		expect(niceMax(41_000)).toBe(50_000);
		expect(niceMax(1_900)).toBe(2_000);
		expect(niceMax(2_200)).toBe(2_500);
	});
	it('keeps an exact step', () => expect(niceMax(50_000)).toBe(50_000));
});

describe('gridValues', () => {
	it('is zero, half and the max', () => expect(gridValues(1000)).toEqual([0, 500, 1000]));
});
