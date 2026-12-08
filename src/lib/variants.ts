import type { Dimension, ItemUnits } from './units';

// How using a variant (Egg yolk) takes its parent (Egg). Within one make, variants of the same
// parent share it: the parent taken is the largest any one variant line needs, not their sum, so
// yolks and whites from the same eggs take those eggs once. Direct use of the parent is added on
// top and never goes through here. A parent counted in whole units is rounded up.

const EPSILON = 1e-9;

/** A variant's own units: it converts only within its own measure. */
export function variantUnits(v: { dimension: Dimension }): ItemUnits {
	return { dimension: v.dimension, gramsPerMl: null, gramsPerEach: null, basePerBatch: null };
}

/** The parent base a variant amount needs, given how much one parent base unit gives. */
export function parentBaseOf(variantBase: number, yieldBase: number): number {
	return variantBase / yieldBase;
}

/** Rounds a count parent up to whole ones, ignoring float noise just above a whole number. */
function whole(base: number): number {
	return Math.ceil(base - EPSILON);
}

/** The running tally of one make: what each parent's variant lines have taken so far. */
export class ParentDraw {
	private readonly max = new Map<string, number>();

	constructor(private readonly isCount: (parentId: string) => boolean) {}

	/**
	 * Records a variant line's parent need (already scaled to the make) and returns how much more
	 * of the parent, in its base unit, this line takes: 0 when an earlier line already took enough.
	 */
	take(parentId: string, parentBase: number): number {
		const before = this.max.get(parentId) ?? 0;
		const after = Math.max(before, parentBase);
		this.max.set(parentId, after);
		if (this.isCount(parentId)) return whole(after) - whole(before);
		return after - before;
	}
}
