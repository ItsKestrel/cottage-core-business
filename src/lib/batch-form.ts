import { costRecipe, recipeWarnings, type CostLine, type WarningLine } from './recipe-cost';
import type { ItemUnits, UnitId } from './units';

/** What the Record batch page needs to know about one recipe line. */
export type BatchFormLine =
	| {
			kind: 'ingredient' | 'packaging';
			itemId: string;
			itemName: string;
			qty: number;
			unit: UnitId;
			units: ItemUnits;
			onHandBase: number;
			qtyBase: number | null;
			per: 'batch' | 'item';
			centsPerBase: number;
			hasCost: boolean;
			/** In a prep container, so a kit already took it out of stock. */
			inContainer: boolean;
	  }
	| { kind: 'extra'; costCents: number; per: 'batch' | 'item' };

export type BatchFormKit = { id: string; batches: number; costCents: number };

/**
 * Kits ticked when the page opens: the asked-for kits when any are waiting, otherwise the oldest
 * kits until their batches reach the multiplier (every kit when they sum to less).
 */
export function preCheckKits(
	kits: { id: string; batches: number }[],
	multiplier: number,
	asked: string[] = []
): string[] {
	const wanted = kits.filter((k) => asked.includes(k.id)).map((k) => k.id);
	if (wanted.length) return wanted;
	// Ruling: a kit is ticked while the sum is still short, even if it then overshoots the
	// multiplier (a 2-batch kit for a multiplier of 1). The user can untick it.
	const out: string[] = [];
	let sum = 0;
	for (const k of kits) {
		if (sum >= multiplier) break;
		out.push(k.id);
		sum += k.batches;
	}
	return out;
}

/**
 * The batch as it would be recorded today: cost per item (null when nothing was made or the
 * count isn't usable) and the short and conversion warnings for what it deducts. Display only;
 * the server's figure is the one kept.
 */
export function batchPreview(
	lines: BatchFormLine[],
	kits: BatchFormKit[],
	mult: number,
	made: number
): { perItemCents: number | null; missingCost: boolean; warnings: string[] } {
	const usable = Number.isInteger(made) && made >= 0 && Number.isInteger(mult) && mult >= 1;
	const count = usable ? made : 0;
	const deducted = lines.filter((l) => l.kind === 'extra' || !(kits.length && l.inContainer));
	// Batch lines scale by the multiplier, per-item lines by the made count.
	const cost = costRecipe(
		deducted.map((l): CostLine => {
			const n = l.per === 'item' && l.kind !== 'ingredient' ? 1 : mult;
			return l.kind === 'extra'
				? { kind: 'extra', cents: l.costCents * n, per: l.per }
				: {
						kind: l.kind,
						qtyBase: l.qtyBase === null ? null : l.qtyBase * n,
						per: l.kind === 'packaging' ? l.per : 'batch',
						centsPerBase: l.centsPerBase,
						hasCost: l.hasCost
					};
		}),
		count
	);
	const total = cost.batchCents + kits.reduce((sum, k) => sum + k.costCents, 0);
	const items = deducted.filter(
		(l): l is Exclude<BatchFormLine, { kind: 'extra' }> => l.kind !== 'extra'
	);
	const warnings = usable
		? recipeWarnings(
				items.map((l): WarningLine => ({
					kind: l.kind,
					itemId: l.itemId,
					itemName: l.itemName,
					qty: l.qty,
					unit: l.unit,
					per: l.kind === 'packaging' ? l.per : 'batch',
					units: l.units,
					onHandBase: l.onHandBase
				})),
				// Per-item lines need made; recipeWarnings multiplies them by yield x batches.
				count / mult,
				mult
			).map((w) => w.message)
		: [];
	return {
		perItemCents: usable && made > 0 ? total / made : null,
		missingCost: cost.missingCost,
		warnings
	};
}
