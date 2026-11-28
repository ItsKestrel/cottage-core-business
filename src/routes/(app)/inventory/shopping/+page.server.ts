import { getDb } from '../../../../lib/server/db';
import {
	orderShortfalls,
	shoppingList,
	suggestPackage
} from '../../../../lib/server/inventory/shopping';
import { UNITS, fromBase, formatQty } from '../../../../lib/units';
import { getItem, type ItemKind } from '../../../../lib/server/inventory/items';
import type { PageServerLoad } from './$types';

const GROUPS: { kind: ItemKind; title: string }[] = [
	{ kind: 'ingredient', title: 'Ingredients' },
	{ kind: 'packaging', title: 'Packaging' },
	{ kind: 'supply', title: 'Supplies' }
];

export const load: PageServerLoad = () => {
	const db = getDb();
	const lines = shoppingList(db);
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
	const forOrders = orderShortfalls(db).map((o) => {
		const item = getItem(db, o.itemId);
		const sug = suggestPackage(db, o.itemId, o.shortBase);
		const short = item
			? `${formatQty(fromBase(o.shortBase, item.displayUnit, item))} ${UNITS[item.displayUnit].label}`
			: `${formatQty(o.shortBase)} ${o.unitLabel}`;
		return {
			id: o.itemId,
			name: o.itemName,
			needText: `Short ${short}`,
			forText: `for ${o.orders.join(', ')}`,
			suggestionText: sug ? `Buy ${sug.count} × ${sug.packageLabel}` : null
		};
	});
	return { groups, forOrders };
};
