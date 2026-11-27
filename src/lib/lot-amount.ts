import { parseAmount } from './amount';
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

/** The number a base amount reads as in its shown unit: "1.68" for 1675 g shown in kg. */
const shownNumber = (base: number, shown: Shown) => amountNumber(base / shown.factor, shown.label);

/**
 * An amount typed in its shown unit, in base units; null when it isn't a number. Text typed back
 * as one of `exact` reads (rounded) is exactly that amount: "1.68" kg for a 1675 g lot is all
 * 1675 g, not 1680 (more than it holds), the same rule as a stock count typed back as shown.
 */
export function typedBase(text: string, shown: Shown, exact: number[] = []): number | null {
	const t = text.trim().replace(/\s+/g, ' ');
	for (const base of exact) if (t === shownNumber(base, shown)) return base;
	const n = parseAmount(t);
	return n === null ? null : Math.round(n * shown.factor * 1e9) / 1e9;
}

/** A base amount that reads the same as `exact` once shown (rounded) is exactly `exact`. */
export const snapBase = (base: number, shown: Shown, exact: number): number =>
	shownNumber(base, shown) === shownNumber(exact, shown) ? exact : base;
