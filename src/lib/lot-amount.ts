import { formatQty, parseUnit } from './units';

// How an amount of a made item reads, shared by the server and Make pages. No money here.

const EPSILON = 1e-9;

/** Batches read as kitchen fractions ("1 1/2"); anything else, or an odd fraction, as formatQty. */
export function batchNumber(n: number): string {
	const whole = Math.floor(n + EPSILON);
	const frac = n - whole;
	if (frac < 0.005) return String(whole);
	for (const d of [2, 3, 4, 8]) {
		const k = Math.round(frac * d);
		if (k > 0 && k < d && Math.abs(frac - k / d) < 0.005) {
			const g = gcd(k, d);
			const f = `${k / g}/${d / g}`;
			return whole ? `${whole} ${f}` : f;
		}
	}
	return formatQty(n);
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

function plural(label: string): string {
	return /(ch|sh|s|x|z)$/.test(label) ? `${label}es` : `${label}s`;
}

/** Batch and count labels take a plural; measured units (g, ml, each) don't. */
const pluralises = (unitLabel: string) => unitLabel === 'batch' || parseUnit(unitLabel) === null;

/** The number alone, as `lotAmountText` writes it: "1 1/2", "46", "400". */
export function amountNumber(n: number, unitLabel: string): string {
	return unitLabel === 'batch' ? batchNumber(n) : formatQty(n);
}

/** The unit as it reads after more than one: "batches", "cookies", "g". */
export function unitPlural(unitLabel: string): string {
	return pluralises(unitLabel) ? plural(unitLabel) : unitLabel;
}

/**
 * "1 1/2 batches", "46 cookies", "400 g". Batch and count labels take a plural; measured units
 * (g, ml, each) don't.
 */
export function lotAmountText(n: number, unitLabel: string): string {
	const one = n > EPSILON && n <= 1 + EPSILON;
	return `${amountNumber(n, unitLabel)} ${one ? unitLabel : unitPlural(unitLabel)}`;
}

/** The unit a person reads and types an amount in, and how many base units one of it is. */
export type Shown = { label: string; factor: number };

/** An amount in base units, written in the unit it's shown in: "1.5 kg", "1/2 batch". */
export const shownText = (base: number, shown: Shown) =>
	lotAmountText(base / shown.factor, shown.label);
