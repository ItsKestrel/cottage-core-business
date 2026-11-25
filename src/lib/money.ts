export function formatMoney(cents: number, currency: string, locale?: string): string {
	if (!Number.isInteger(cents)) throw new RangeError('cents must be an integer');
	return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

/** Unit price from fractional cents: whole cents from 10 cents up, up to 4 decimals below that. */
export function formatUnitPrice(centsPerUnit: number, currency: string, locale = 'en-US'): string {
	if (Math.abs(centsPerUnit) >= 10) return formatMoney(Math.round(centsPerUnit), currency, locale);
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency,
		minimumFractionDigits: 2,
		maximumFractionDigits: 4
	}).format(centsPerUnit / 100);
}
