import { qtyBaseOf } from './recipe-cost';
import type { ItemUnits, UnitId } from './units';

export type CostLine = {
	key: string;
	kind: 'content' | 'packaging';
	/** Parsed amount; null when blank or unparseable. */
	qty: number | null;
	unit: UnitId;
	units: ItemUnits;
	/** 0 when unknown, and also for a No cost item. */
	centsPerBase: number;
	/** The item's own cost is incomplete: unknown, as opposed to a known $0. */
	costIncomplete: boolean;
};

export type PackCost = {
	cents: number;
	incomplete: boolean;
	lines: { key: string; cents: number | null }[];
};

/**
 * Cost of one pack: contents at the made items' cost, packaging at its average cost. Null when
 * there are no content lines. Incomplete when a line has no cost or can't convert its unit; the
 * sum still counts every line that does cost.
 */
export function packCost(lines: CostLine[]): PackCost | null {
	if (!lines.some((l) => l.kind === 'content')) return null;
	let cents = 0;
	let incomplete = false;
	const out: PackCost['lines'] = [];
	for (const l of lines) {
		const base = l.qty === null ? null : qtyBaseOf(l.qty, l.unit, l.units);
		const lineIncomplete = base === null || l.costIncomplete;
		if (lineIncomplete) incomplete = true;
		if (base !== null) cents += base * l.centsPerBase;
		out.push({ key: l.key, cents: lineIncomplete ? null : base * l.centsPerBase });
	}
	return { cents, incomplete, lines: out };
}
