import { getDb } from '../../../../lib/server/db';
import { shoppingList } from '../../../../lib/server/inventory/shopping';
import { UNITS, fromBase, formatQty } from '../../../../lib/units';
import type { ItemKind } from '../../../../lib/server/inventory/items';
import type { PageServerLoad } from './$types';

const GROUPS: { kind: ItemKind; title: string }[] = [
	{ kind: 'ingredient', title: 'Ingredients' },
	{ kind: 'packaging', title: 'Packaging' },
	{ kind: 'supply', title: 'Supplies' }
];

export const load: PageServerLoad = () => {
	const lines = shoppingList(getDb());
	const groups = GROUPS.map((g) => ({
		title: g.title,
		lines: lines
			.filter((l) => l.item.kind === g.kind)
			.map((l) => {
				const unit = l.item.displayUnit;
				return {
					id: l.item.id,
					name: l.item.name,
					needText: `Need ${formatQty(fromBase(l.neededBase, unit, l.item))} ${UNITS[unit].label}`,
					suggestionText: l.suggestion
						? `Buy ${l.suggestion.count} \u00d7 ${l.suggestion.packageLabel}`
						: null
				};
			})
	})).filter((g) => g.lines.length > 0);
	return { groups };
};
