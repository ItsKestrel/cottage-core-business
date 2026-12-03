import { describe, expect, it } from 'vitest';
import { perBatchCount } from '../../src/lib/make-batches';

describe('perBatchCount', () => {
	it('gives the whole number of batches from 2 up', () => {
		expect(perBatchCount(3)).toBe(3);
		expect(perBatchCount(2)).toBe(2);
		expect(perBatchCount(3.0000000001)).toBe(3);
	});

	it('gives nothing for one batch or a fraction', () => {
		for (const n of [1, 1.5, 0.5, 2.5, 0, NaN]) expect(perBatchCount(n)).toBeNull();
	});
});
