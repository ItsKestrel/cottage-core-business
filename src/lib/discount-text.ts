export type DiscountValue = { kind: 'percent'; bps: number } | { kind: 'amount'; cents: number };

const NUMBER = /^(\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

/**
 * Reads a discount typed by a person: "10%" or "7.25%" is a percent, "$2.00", "2" or "2.5" is a
 * dollar amount. Anything else, zero, or a percent over 100 is null.
 */
export function parseDiscountText(text: string): DiscountValue | null {
	let t = (text ?? '').trim();
	if (!t) return null;
	if (t.endsWith('%')) {
		t = t.slice(0, -1).trim();
		if (!NUMBER.test(t)) return null;
		const bps = Math.round(Number(t) * 100);
		return bps >= 1 && bps <= 10000 ? { kind: 'percent', bps } : null;
	}
	if (t.startsWith('$')) t = t.slice(1).trim();
	if (!NUMBER.test(t)) return null;
	const cents = Math.round(Number(t) * 100);
	return cents >= 1 ? { kind: 'amount', cents } : null;
}

/** The text form of a discount: "10%", "7.25%", "$2.00". */
export function discountText(d: DiscountValue): string {
	if (d.kind === 'percent') return `${Number((d.bps / 100).toFixed(2))}%`;
	return `$${(d.cents / 100).toFixed(2)}`;
}
