import { describe, expect, it } from 'vitest';
import { freeStock, tileText } from '../../src/lib/held-stock';

describe('freeStock', () => {
	it('holds fresh first, then frozen, never below 0', () => {
		expect(freeStock(12, 4, 6)).toEqual({ freeFresh: 6, freeFrozen: 4 });
		expect(freeStock(3, 4, 6)).toEqual({ freeFresh: 0, freeFrozen: 1 });
		expect(freeStock(1, 0, 6)).toEqual({ freeFresh: 0, freeFrozen: 0 });
	});
});

describe('tileText', () => {
	it('adds how many are held', () => {
		expect(tileText(6, 0, 6)).toBe('6 left · 6 held');
		expect(tileText(0, 2, 6)).toBe('Sold out · 2 frozen · 6 held');
		expect(tileText(0, 0, 6)).toBe('Sold out · 6 held');
		expect(tileText(3, 0, 0)).toBe('3 left');
		expect(tileText(0, 0, 0)).toBe('Sold out');
	});
});
