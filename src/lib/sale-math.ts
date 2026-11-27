// Pure discount and tax math shared by the selling screen (client) and the
// sales service (server). No server imports. Money is integer cents; rates are
// basis points. Rounding is half away from zero to the cent.

export type Discount = { kind: 'percent'; bps: number } | { kind: 'amount'; cents: number };

export type MathLine = {
	qty: number;
	listPriceCents: number;
	taxable: boolean;
	discount: Discount | null;
};

export type TaxSetup = { mode: 'off' | 'added' | 'included'; rateBps: number };

export type PricedLine = {
	listTotalCents: number;
	/** Line discount plus its share of the sale discount: listTotal - discount = charged. */
	discountCents: number;
	/** This line's share of the sale discount. */
	saleShareCents: number;
	/** list total - line discount - sale share; never below 0. */
	chargedCents: number;
	taxCents: number;
};

export type PricedSale = {
	lines: PricedLine[];
	/** Sum of list totals. */
	subtotalCents: number;
	/** All discounts: line discounts plus the sale discount. */
	discountCents: number;
	taxCents: number;
	totalCents: number;
};

export function roundCents(x: number): number {
	return Math.sign(x) * Math.round(Math.abs(x));
}

function discountOn(base: number, d: Discount | null): number {
	if (!d || base <= 0) return 0;
	if (d.kind === 'percent') return Math.min(base, Math.max(0, roundCents((base * d.bps) / 10000)));
	return Math.min(Math.max(0, d.cents), base);
}

/**
 * Split `total` across `weights` in proportion, largest remainder, so the shares
 * add up exactly. Ties are broken by line order (earlier line first) so results
 * are deterministic.
 */
export function allocate(total: number, weights: number[]): number[] {
	const sum = weights.reduce((s, w) => s + w, 0);
	if (sum <= 0 || total <= 0) return weights.map(() => 0);
	const exact = weights.map((w) => (total * w) / sum);
	const shares = exact.map((e) => Math.floor(e));
	let left = total - shares.reduce((s, v) => s + v, 0);
	const order = exact
		.map((e, i) => ({ i, rem: e - Math.floor(e) }))
		.filter((o) => weights[o.i] > 0)
		.sort((a, b) => b.rem - a.rem || a.i - b.i);
	for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length) {
		shares[order[k].i]++;
		left--;
	}
	return shares;
}

export function priceSale(
	lines: MathLine[],
	saleDiscount: Discount | null,
	tax: TaxSetup
): PricedSale {
	const listTotals = lines.map((l) => l.qty * l.listPriceCents);
	const lineDiscounts = lines.map((l, i) => discountOn(listTotals[i], l.discount));
	const nets = listTotals.map((t, i) => t - lineDiscounts[i]);
	const netSum = nets.reduce((s, n) => s + n, 0);
	const saleTotal = discountOn(netSum, saleDiscount);
	const shares = allocate(saleTotal, nets);
	const charged = nets.map((n, i) => Math.max(0, n - shares[i]));

	const taxableWeights = charged.map((c, i) => (lines[i].taxable ? c : 0));
	const T = taxableWeights.reduce((s, c) => s + c, 0);
	let taxCents = 0;
	if (tax.mode === 'added') taxCents = roundCents((T * tax.rateBps) / 10000);
	else if (tax.mode === 'included')
		taxCents = roundCents((T * tax.rateBps) / (10000 + tax.rateBps));
	const lineTax = allocate(taxCents, taxableWeights);

	const chargedSum = charged.reduce((s, c) => s + c, 0);
	return {
		lines: lines.map((_, i) => ({
			listTotalCents: listTotals[i],
			discountCents: lineDiscounts[i] + shares[i],
			saleShareCents: shares[i],
			chargedCents: charged[i],
			taxCents: lineTax[i]
		})),
		subtotalCents: listTotals.reduce((s, t) => s + t, 0),
		discountCents: lineDiscounts.reduce((s, d) => s + d, 0) + saleTotal,
		taxCents,
		totalCents: tax.mode === 'added' ? chargedSum + taxCents : chargedSum
	};
}
