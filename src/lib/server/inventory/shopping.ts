import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { recipeStages } from '../db/schema';
import { isBelowMinimum, listItems, listPackages, type Item, type ItemKind } from './items';

export type ShoppingLine = {
	item: Item;
	neededBase: number;
	suggestion: { packageLabel: string; count: number } | null;
};

export type LowLine = {
	item: Item;
	neededBase: number;
	action: 'buy' | 'make';
	recipeId: string | null;
	suggestion: ShoppingLine['suggestion'];
};

const KIND_ORDER: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];
// Guards against float noise (e.g. 10 / 5 = 2.0000000001) inflating the count.
const EPS = 1e-9;

/** Every item below its minimum: bought items to buy, made items to make. */
export function lowStock(db: AppDb): LowLine[] {
	const lines: LowLine[] = [];
	for (const item of listItems(db)) {
		if (item.minimumBase === null || !isBelowMinimum(item.onHandBase, item.minimumBase)) continue;
		const neededBase = item.minimumBase - item.onHandBase;
		if (item.kind === 'made') {
			const recipeId = item.producingStageId
				? (db
						.select({ recipeId: recipeStages.recipeId })
						.from(recipeStages)
						.where(eq(recipeStages.id, item.producingStageId))
						.get()?.recipeId ?? null)
				: null;
			lines.push({ item, neededBase, action: 'make', recipeId, suggestion: null });
			continue;
		}
		let best: { label: string; count: number; total: number } | null = null;
		for (const p of listPackages(db, item.id)) {
			if (!(p.sizeBase > 0)) continue;
			const count = Math.max(1, Math.ceil(neededBase / p.sizeBase - EPS));
			const total = count * p.sizeBase;
			if (
				!best ||
				total < best.total - EPS ||
				(Math.abs(total - best.total) <= EPS && count < best.count)
			)
				best = { label: p.label, count, total };
		}
		lines.push({
			item,
			neededBase,
			action: 'buy',
			recipeId: null,
			suggestion: best ? { packageLabel: best.label, count: best.count } : null
		});
	}
	// listItems is already sorted by name, and Array.sort is stable.
	return lines.sort((a, b) => KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind));
}

export function shoppingList(db: AppDb): ShoppingLine[] {
	return lowStock(db)
		.filter((l) => l.action === 'buy')
		.map(({ item, neededBase, suggestion }) => ({ item, neededBase, suggestion }));
}
