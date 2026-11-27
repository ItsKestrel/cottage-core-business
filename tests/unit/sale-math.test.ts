import { describe, expect, it } from 'vitest';
import { priceSale, type PricedSale } from '../../src/lib/sale-math';

function expectIdentity(r: PricedSale) {
	for (const l of r.lines) expect(l.listTotalCents - l.discountCents).toBe(l.chargedCents);
}

const off = { mode: 'off', rateBps: 0 } as const;

describe('priceSale', () => {
	it('included tax: $5.00 at 7% holds 33c', () => {
		const r = priceSale([{ qty: 1, listPriceCents: 500, taxable: true, discount: null }], null, {
			mode: 'included',
			rateBps: 700
		});
		expectIdentity(r);
		expect(r.taxCents).toBe(33);
		expect(r.totalCents).toBe(500);
		expect(r.lines[0].taxCents).toBe(33);
	});

	it('added tax rounds half up', () => {
		const r = priceSale([{ qty: 1, listPriceCents: 250, taxable: true, discount: null }], null, {
			mode: 'added',
			rateBps: 725
		});
		expectIdentity(r);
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
		expectIdentity(r);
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
		expectIdentity(r);
		expect(r.lines[0].chargedCents).toBe(0);
		expect(r.totalCents).toBe(0);
	});

	it('line and sale discounts stack', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 300, taxable: false, discount: { kind: 'amount', cents: 50 } }],
			{ kind: 'percent', bps: 1000 },
			off
		);
		expectIdentity(r);
		expect(r.lines[0].discountCents).toBe(75);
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

	it('a line percent discount rounds half away from zero', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 250, taxable: false, discount: { kind: 'percent', bps: 1500 } }],
			null,
			off
		);
		expect(r.lines[0].discountCents).toBe(38);
		expect(r.lines[0].chargedCents).toBe(212);
	});

	it('included tax works with a sale discount', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 500, taxable: true, discount: null }],
			{ kind: 'amount', cents: 100 },
			{ mode: 'included', rateBps: 700 }
		);
		expect(r.totalCents).toBe(400);
		expect(r.taxCents).toBe(26);
	});

	it('all-zero-net lines price to zero without dividing by zero', () => {
		const r = priceSale(
			[{ qty: 1, listPriceCents: 0, taxable: true, discount: null }],
			{ kind: 'percent', bps: 1000 },
			{ mode: 'added', rateBps: 700 }
		);
		expect(r.totalCents).toBe(0);
		expect(r.taxCents).toBe(0);
		expect(r.lines[0].chargedCents).toBe(0);
	});

	it('listTotal - discount equals charged on every line', () => {
		const r = priceSale(
			[
				{ qty: 3, listPriceCents: 333, taxable: true, discount: { kind: 'percent', bps: 700 } },
				{ qty: 1, listPriceCents: 199, taxable: false, discount: null },
				{ qty: 2, listPriceCents: 41, taxable: true, discount: { kind: 'amount', cents: 10 } }
			],
			{ kind: 'percent', bps: 1234 },
			{ mode: 'added', rateBps: 825 }
		);
		expectIdentity(r);
		expect(r.lines.reduce((s, l) => s + l.taxCents, 0)).toBe(r.taxCents);
	});
});
