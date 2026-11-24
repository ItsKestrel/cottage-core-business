export function formatMoney(cents: number, currency: string, locale?: string): string {
	if (!Number.isInteger(cents)) throw new RangeError('cents must be an integer');
	return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}
