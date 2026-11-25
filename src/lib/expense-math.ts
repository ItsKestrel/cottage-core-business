/**
 * Spread a signed adjustment (tax, coupons, discounts) over lines by their share
 * of the subtotal. Largest remainder on the absolute value, sign applied after;
 * ties go to the lower index. Shares are integers summing exactly to adjustmentCents.
 */
export function allocateAdjustment(lineCents: number[], adjustmentCents: number): number[] {
	const shares = lineCents.map(() => 0);
	if (lineCents.length === 0 || adjustmentCents === 0) return shares;
	const subtotal = lineCents.reduce((a, b) => a + b, 0);
	if (subtotal === 0) throw new RangeError('Cannot spread an adjustment over zero-value lines');
	const abs = Math.abs(adjustmentCents);
	const sign = adjustmentCents < 0 ? -1 : 1;
	const rems = lineCents.map((line, i) => {
		const product = abs * line;
		shares[i] = Math.floor(product / subtotal);
		return { i, rem: product % subtotal };
	});
	let left = abs - shares.reduce((a, b) => a + b, 0);
	rems.sort((a, b) => b.rem - a.rem || a.i - b.i);
	for (const { i } of rems) {
		if (left <= 0) break;
		shares[i] += 1;
		left -= 1;
	}
	return shares.map((s) => (s === 0 ? 0 : s * sign));
}

export type ExpenseSummary = {
	subtotalCents: number;
	adjustmentCents: number;
	businessCents: number;
	personalCents: number;
	lineTotals: number[];
};

export function summarizeExpense(
	amountCents: number,
	lineCents: number[],
	adjustmentCents: number
): ExpenseSummary {
	if (lineCents.length === 0) {
		return {
			subtotalCents: 0,
			adjustmentCents: 0,
			businessCents: amountCents,
			personalCents: 0,
			lineTotals: []
		};
	}
	const shares = allocateAdjustment(lineCents, adjustmentCents);
	const subtotalCents = lineCents.reduce((a, b) => a + b, 0);
	const businessCents = subtotalCents + adjustmentCents;
	return {
		subtotalCents,
		adjustmentCents,
		businessCents,
		personalCents: amountCents - businessCents,
		lineTotals: lineCents.map((c, i) => c + shares[i])
	};
}
