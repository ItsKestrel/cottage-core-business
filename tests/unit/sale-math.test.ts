import { describe, expect, it } from 'vitest';
import { priceSale } from '../../src/lib/sale-math';

const off = { mode: 'off', rateBps: 0 } as const;

describe('priceSale', () => {
	it('included tax: $5.00 at 7% holds 33c', () => {
		const r = priceSale([{ qty: 1, listPriceCents: 500, taxable: true, discount: null }], null, {
			mode: 'included',
			rateBps: 700
		});
		expect(r.taxCents).toBe(33);
		expect(r.totalCents).toBe(500);
		expect(r.lines[0].taxCents).toBe(33);
	});

	it('added tax rounds half up', () => {
		const r = priceSale([{ qty: 1, listPriceCents: 250, taxable: true, discount: null }], null, {
			mode: 'added',
			rateBps: 725
		});
		expect(r.taxCents).toBe(18);
		expect(r.totalCents).toBe(268);
	});

	it('a percent sale discount spreads by line and taxes only taxable lines', () => {
		const r = priceSale(
			[
				{ qty: 2, listPriceCents: 250, taxable: true, discount: null },
				{ qty: 1, listPriceCents: 800, taxable: false, discount: null }
			],
			{ kind: 'percent', bps: 1000 },
			{ mode: 'added', rateBps: 700 }
		);
		expect(r.discountCents).toBe(130);
		expect(r.lines.map((l) => l.chargedCents)).toEqual([450, 720]);
		expect(r.taxCents).toBe(32);
		expect(r.lines.map((l) => l.taxCents)).toEqual([32, 0]);
		expect(r.totalCents).toBe(1202);
	});

	it('an amount discount never makes a line negative', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 800, taxable: false, discount: null }],
			{ kind: 'amount', cents: 2000 },
			off
		);
		expect(r.lines[0].chargedCents).toBe(0);
		expect(r.totalCents).toBe(0);
	});

	it('line and sale discounts stack', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 300, taxable: false, discount: { kind: 'amount', cents: 50 } }],
			{ kind: 'percent', bps: 1000 },
			off
		);
		expect(r.lines[0].discountCents).toBe(50);
		expect(r.lines[0].chargedCents).toBe(225);
	});

	it('shares always add up to the sale discount', () => {
		const r = priceSale(
			[1, 2, 3].map(() => ({ qty: 1, listPriceCents: 100, taxable: false, discount: null })),
			{ kind: 'amount', cents: 100 },
			off
		);
		expect(r.discountCents).toBe(100);
		expect(r.lines.reduce((s, l) => s + 100 - l.chargedCents, 0)).toBe(100);
		expect(r.totalCents).toBe(200);
	});
});
