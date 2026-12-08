import {
	UNITS,
	UnitConversionError,
	formatQty,
	fromBase,
	toBase,
	type ItemUnits,
	type UnitId
} from './units';
import { ParentDraw } from './variants';

export type CostLine =
	| {
			kind: 'ingredient' | 'packaging';
			qtyBase: number | null;
			per: 'batch' | 'item';
			centsPerBase: number;
			hasCost: boolean;
			/** A made item costed from a roll-up that is missing some lines: counts, but flags. */
			incomplete?: boolean;
	  }
	| { kind: 'extra'; cents: number; per: 'batch' | 'item' };

export type RecipeCost = {
	lineCents: number[];
	batchCents: number;
	perItemCents: number;
	missingCost: boolean;
};

export function costRecipe(lines: CostLine[], yieldCount: number): RecipeCost {
	let missingCost = false;
	const lineCents = lines.map((line) => {
		const mult = line.per === 'item' ? yieldCount : 1;
		if (line.kind === 'extra') return line.cents * mult;
		if (line.incomplete) missingCost = true;
		if (!line.hasCost || line.qtyBase === null) {
			missingCost = true;
			return 0;
		}
		return line.qtyBase * line.centsPerBase * mult;
	});
	const batchCents = lineCents.reduce((a, b) => a + b, 0);
	return {
		lineCents,
		batchCents,
		perItemCents: yieldCount > 0 ? batchCents / yieldCount : 0,
		missingCost
	};
}

export function marginOf(
	priceCents: number,
	perItemCents: number
): { marginCents: number; marginPercent: number | null } {
	const marginCents = priceCents - perItemCents;
	return {
		marginCents,
		marginPercent: priceCents > 0 ? (marginCents / priceCents) * 100 : null
	};
}

export function isLowMargin(
	priceCents: number,
	cost: RecipeCost,
	thresholdPercent: number
): boolean {
	if (cost.missingCost || !(priceCents > 0)) return false;
	const { marginPercent } = marginOf(priceCents, cost.perItemCents);
	return marginPercent !== null && marginPercent < thresholdPercent;
}

/** Base amount for a typed qty and unit, or null when the item can't convert it yet. */
export function qtyBaseOf(qty: number, unit: UnitId, units: ItemUnits): number | null {
	try {
		return toBase(qty, unit, units);
	} catch (e) {
		if (e instanceof UnitConversionError) return null;
		throw e;
	}
}

export type WarningLine = {
	kind: 'ingredient' | 'packaging';
	itemId: string;
	itemName: string;
	qty: number;
	unit: UnitId;
	per: 'batch' | 'item';
	units: ItemUnits;
	onHandBase: number;
	/** An item whose stock isn't tracked is never short. */
	untracked?: boolean;
	/**
	 * A line on a variant: the fields above are its parent's (unit is the parent's display unit),
	 * and `parentBase` is the parent this line needs for its qty (null when it can't be worked
	 * out). Variants of one parent share it, as in a make.
	 */
	variant?: { name: string; parentBase: number | null; countParent: boolean };
};

export type RecipeWarning = {
	/** `stage`: a stage's setup is missing something; `lots`: lots stored under an old setup. */
	kind: 'conversion' | 'short' | 'stage' | 'lots';
	/** The line's item, or the stored item for stage and lots warnings ('' when none yet). */
	itemId: string;
	message: string;
};

export function recipeWarnings(
	lines: WarningLine[],
	yieldCount: number,
	batches: number
): RecipeWarning[] {
	const warnings: RecipeWarning[] = [];
	const needs = new Map<string, { line: WarningLine; need: number }>();
	const counted = new Set(lines.filter((l) => l.variant?.countParent).map((l) => l.itemId));
	const draw = new ParentDraw((id) => counted.has(id));
	const add = (line: WarningLine, amount: number) => {
		const entry = needs.get(line.itemId);
		if (entry) entry.need += amount;
		else needs.set(line.itemId, { line, need: amount });
	};
	for (const line of lines) {
		const mult = (line.per === 'item' ? yieldCount : 1) * batches;
		if (line.variant) {
			if (line.variant.parentBase === null) {
				warnings.push({
					kind: 'conversion',
					itemId: line.itemId,
					message: `${line.variant.name}: enter how much one ${line.itemName} gives again`
				});
				continue;
			}
			add(line, draw.take(line.itemId, line.variant.parentBase * mult));
			continue;
		}
		let base: number;
		try {
			base = toBase(line.qty, line.unit, line.units);
		} catch (e) {
			if (!(e instanceof UnitConversionError)) throw e;
			warnings.push({
				kind: 'conversion',
				itemId: line.itemId,
				message: `${line.itemName}: ${e.message}`
			});
			continue;
		}
		add(line, base * mult);
	}
	for (const { line, need } of needs.values()) {
		if (line.untracked) continue;
		if (need > Math.max(line.onHandBase, 0) + need * 1e-9) {
			const show = (x: number) => formatQty(fromBase(x, line.unit, line.units));
			const label = UNITS[line.unit].label;
			warnings.push({
				kind: 'short',
				itemId: line.itemId,
				message: `Short on ${line.itemName}: need ${show(need)} ${label}, have ${show(Math.max(line.onHandBase, 0))} ${label}`
			});
		}
	}
	return warnings;
}
