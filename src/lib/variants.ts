import type { CostLine, WarningLine } from './recipe-cost';
import { UnitConversionError, toBase, type Dimension, type ItemUnits, type UnitId } from './units';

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

/**
 * The parent base a variant line needs, from its amount in the variant's base unit; null when
 * that amount can't be worked out or the yield needs entering again.
 */
export function variantNeed(
	variantBase: number | null,
	v: { yieldBase: number; needsYield: boolean }
): number | null {
	if (variantBase === null || v.needsYield || !(v.yieldBase > 0)) return null;
	return parentBaseOf(variantBase, v.yieldBase);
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

/** A recipe editor entry for a variant: its parent's figures, so cost and stock go through it. */
export type VariantOf = {
	/** The variant's own measure. */
	dimension: 'mass' | 'volume' | 'count';
	parentId: string;
	parentName: string;
	/** Variant base units one parent base unit gives. */
	yieldBase: number;
	countParent: boolean;
	needsYield: boolean;
	units: ItemUnits;
	displayUnit: UnitId;
	centsPerBase: number;
	hasCost: boolean;
	onHandBase: number;
	untracked: boolean;
};

/**
 * A recipe editor line on a variant, as the server costs and warns it: the cost line takes from
 * `draw` (shared with the recipe's other lines, in order) and the warning line is the parent's.
 */
export function variantLive(
	name: string,
	v: VariantOf,
	qty: number,
	unit: UnitId,
	draw: ParentDraw
): { cost: Exclude<CostLine, { kind: 'extra' }>; warn: WarningLine } {
	let own: number | null;
	try {
		own = toBase(qty, unit, variantUnits(v));
	} catch (e) {
		if (!(e instanceof UnitConversionError)) throw e;
		own = null;
	}
	const need = variantNeed(own, v);
	return {
		cost: {
			kind: 'ingredient',
			qtyBase: need === null ? null : draw.take(v.parentId, need),
			per: 'batch',
			centsPerBase: v.centsPerBase,
			hasCost: v.hasCost
		},
		warn: {
			kind: 'ingredient',
			itemId: v.parentId,
			itemName: v.parentName,
			qty,
			unit: v.displayUnit,
			per: 'batch',
			units: v.units,
			onHandBase: v.onHandBase,
			untracked: v.untracked,
			variant: { name, parentBase: need, countParent: v.countParent }
		}
	};
}
