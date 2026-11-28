// Chart axis math, in integer cents.

/** The smallest of 1, 2, 2.5 or 5 times a power of ten that is at least `maxCents`. Zero gives 1000. */
export function niceMax(maxCents: number): number {
	if (!(maxCents > 0)) return 1000;
	const k = Math.pow(10, Math.floor(Math.log10(maxCents)));
	for (const step of [1, 2, 2.5, 5, 10]) {
		const v = Math.round(step * k);
		if (v >= maxCents) return v;
	}
	return 10 * k;
}

/** The three grid lines: bottom, middle and top. */
export function gridValues(max: number): [number, number, number] {
	return [0, max / 2, max];
}
