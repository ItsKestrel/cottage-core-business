const EPSILON = 1e-9;

/**
 * How many single batches a Make stage can be shown as: the whole number of batches from 2 up.
 * Null for one batch or a fraction, which show totals only (no 1-batch switch).
 */
export function perBatchCount(batches: number): number | null {
	if (!Number.isFinite(batches)) return null;
	const n = Math.round(batches);
	return n >= 2 && Math.abs(batches - n) < EPSILON ? n : null;
}
