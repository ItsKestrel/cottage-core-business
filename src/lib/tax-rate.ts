/** A tax rate typed as a percent with up to 2 decimals ("6.5", ".25") to basis points, or null. */
export function percentToBps(text: string): number | null {
	const t = text.trim();
	return /^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(t) ? Math.round(Number(t) * 100) : null;
}

/** Basis points as the percent text a person would type, e.g. 650 -> '6.5'. */
export function bpsToPercent(bps: number): string {
	return String(Number((bps / 100).toFixed(2)));
}
