import { describe, expect, it } from 'vitest';
import { snapBase, typedBase } from '../../src/lib/lot-amount';

const kg = { label: 'kg', factor: 1000 };
const batch = { label: 'batch', factor: 1 };

describe('typedBase', () => {
	it('takes an amount typed back as shown (rounded) as exactly that amount', () => {
		// A 1675 g lot reads "1.68" kg: typed back, it is all 1675 g, not 1680.
		expect(typedBase('1.68', kg, [1675])).toBe(1675);
		expect(typedBase(' 1.68 ', kg, [1675])).toBe(1675);
		// 1674.6 g reads "1.67": typed back, nothing is left open.
		expect(typedBase('1.67', kg, [1674.6])).toBe(1674.6);
		// Any other amount is read as typed.
		expect(typedBase('1.6', kg, [1675])).toBe(1600);
		expect(typedBase('1.67', kg, [1675])).toBe(1670);
		// The first amount that reads the same wins.
		expect(typedBase('1.68', kg, [1677, 1675])).toBe(1677);
		expect(typedBase('1 1/2', batch, [1.5])).toBe(1.5);
		expect(typedBase('1/3', batch, [1 / 3 + 1e-12])).toBe(1 / 3 + 1e-12);
		expect(typedBase('lots', kg, [1675])).toBeNull();
		expect(typedBase('', kg, [])).toBeNull();
	});
});

describe('snapBase', () => {
	it('snaps a base amount that reads the same as the exact one', () => {
		expect(snapBase(1680, kg, 1675)).toBe(1675);
		expect(snapBase(1670, kg, 1675)).toBe(1670);
		expect(snapBase(0.5, batch, 0.5)).toBe(0.5);
		expect(snapBase(0.3333333333, batch, 1 / 3)).toBe(1 / 3);
	});
});
