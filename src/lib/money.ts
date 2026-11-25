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

/**
 * Parse typed money into integer cents using string arithmetic.
 * Blank gives null; anything that is not money throws a RangeError.
 */
export function parseMoney(text: string, opts: { allowNegative?: boolean } = {}): number | null {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	const pattern = opts.allowNegative
		? /^(-)?\s*\$?\s*(\d*)(?:\.(\d{0,2}))?$/
		: /^()\s*\$?\s*(\d*)(?:\.(\d{0,2}))?$/;
	const m = pattern.exec(trimmed);
	const whole = m?.[2] ?? '';
	const frac = m?.[3];
	// Need at least one digit, and a bare "." with no digits is not money.
	if (!m || (whole === '' && !frac)) throw new RangeError('Enter an amount like 4.99');
	const cents = Number(whole || '0') * 100 + Number((frac ?? '').padEnd(2, '0'));
	if (!Number.isSafeInteger(cents)) throw new RangeError('Enter an amount like 4.99');
	return m[1] ? -cents : cents;
}

/** Integer cents as the text a person would type into a money field, e.g. 499 -> '4.99'. */
export function moneyInput(cents: number): string {
	if (!Number.isInteger(cents)) throw new RangeError('cents must be an integer');
	const abs = Math.abs(cents);
	return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
