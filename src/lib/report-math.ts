/** Gross profit as a whole percent of sales; null when there are no sales. */
export function marginPct(salesCents: number, profitCents: number): number | null {
	if (salesCents <= 0) return null;
	return Math.round((profitCents / salesCents) * 100);
}

/**
 * Each payment's share of the order's sales tax, using cumulative rounding so
 * the shares add up to the order's tax once payments add up to its total.
 * Refunds (negative amounts) get negative shares.
 */
export function taxShares(
	payments: { id: string; amountCents: number }[],
	orderTaxCents: number,
	orderTotalCents: number
): Map<string, number> {
	const shares = new Map<string, number>();
	if (orderTotalCents <= 0 || orderTaxCents === 0) {
		for (const p of payments) shares.set(p.id, 0);
		return shares;
	}
	let cum = 0;
	let prevRounded = 0;
	for (const p of payments) {
		cum += p.amountCents;
		const rounded = Math.round((cum * orderTaxCents) / orderTotalCents);
		shares.set(p.id, rounded - prevRounded);
		prevRounded = rounded;
	}
	return shares;
}

export function change(
	current: number,
	previous: number
): { cents: number; dir: 'up' | 'down' | 'same' } {
	const cents = current - previous;
	return { cents, dir: cents > 0 ? 'up' : cents < 0 ? 'down' : 'same' };
}

function csvField(value: string | number | null): string {
	if (value === null) return '';
	const s = String(value);
	return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with CRLF line endings, a header row and no BOM. */
export function csvText(header: string[], rows: (string | number | null)[][]): string {
	return [header, ...rows].map((r) => r.map(csvField).join(',') + '\r\n').join('');
}

/** Cents as a plain decimal, e.g. 1234.5 -> "12.35", -500 -> "-5.00". */
export function csvMoney(cents: number): string {
	const rounded = Math.round(Math.abs(cents));
	const text = `${Math.floor(rounded / 100)}.${String(rounded % 100).padStart(2, '0')}`;
	return cents < 0 && rounded > 0 ? `-${text}` : text;
}
