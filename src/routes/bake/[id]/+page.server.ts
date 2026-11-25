import { error } from '@sveltejs/kit';
import { getDb } from '../../../lib/server/db';
import { getRecipe } from '../../../lib/server/recipes/recipes';
import { getSettings } from '../../../lib/server/settings';
import { recipeWarnings, type WarningLine } from '../../../lib/recipe-cost';
import { parseAmount } from '../../../lib/amount';
import { UNITS, formatQty } from '../../../lib/units';
import type { PageServerLoad } from './$types';

type BakeLine = { name: string; amount: string; unit: string };

export type BakeView = {
	id: string;
	name: string;
	batches: number;
	yieldCount: number;
	photo: boolean;
	lockMinutes: number;
	containers: { number: number; name: string; lines: BakeLine[] }[];
	duringBaking: BakeLine[];
	steps: string[];
	warnings: string[];
};

function batchesOf(raw: string | null): number {
	const n = raw === null ? null : parseAmount(raw);
	return n !== null && n > 0 && n <= 100 ? n : 1;
}

// No money, ever: the view is built field by field from the recipe, never spread from it.
export const load: PageServerLoad = ({ params, url }): BakeView => {
	const db = getDb();
	const r = getRecipe(db, params.id);
	if (!r) error(404, 'Recipe not found');
	const batches = batchesOf(url.searchParams.get('batches'));

	const containers = r.containers.map((c) => ({
		number: c.number,
		name: c.name,
		lines: [] as BakeLine[]
	}));
	const byId = new Map(r.containers.map((c, i) => [c.id, containers[i]]));
	const duringBaking: BakeLine[] = [];
	const warnLines: WarningLine[] = [];
	for (const l of r.lines) {
		if (l.kind === 'extra') continue;
		warnLines.push({
			kind: l.kind,
			itemId: l.itemId,
			itemName: l.itemName,
			qty: l.qty,
			unit: l.unit,
			per: l.per,
			units: l.units,
			onHandBase: l.onHandBase
		});
		// Packaging is not baked: it only counts toward shortages.
		if (l.kind !== 'ingredient') continue;
		const line = {
			name: l.itemName,
			amount: formatQty(l.qty * batches),
			unit: UNITS[l.unit].label
		};
		((l.containerId && byId.get(l.containerId)?.lines) || duringBaking).push(line);
	}

	return {
		id: r.id,
		name: r.name,
		batches,
		yieldCount: Number(formatQty(r.yieldCount * batches)),
		photo: r.photo !== null,
		lockMinutes: getSettings(db)?.bakingLockMinutes ?? 60,
		containers,
		duringBaking,
		steps: [...r.steps],
		warnings: recipeWarnings(warnLines, r.yieldCount, batches).map((w) => w.message)
	};
};
