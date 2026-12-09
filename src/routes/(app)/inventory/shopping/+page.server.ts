import { getDb } from '../../../../lib/server/db';
import { shoppingWithPlans, suggestPackage } from '../../../../lib/core/inventory/shopping';
import { getSettings } from '../../../../lib/core/settings';
import { todayYmd } from '../../../../lib/dates';
import { UNITS, fromBase, formatQty } from '../../../../lib/units';
import { getItem, type ItemKind } from '../../../../lib/core/inventory/items';
import type { PageServerLoad } from './$types';
import { mapSeq } from '../../../../lib/core/async';
import { runExclusive } from '../../../../lib/core/db/lock';

const GROUPS: { kind: ItemKind; title: string }[] = [
	{ kind: 'ingredient', title: 'Ingredients' },
	{ kind: 'packaging', title: 'Packaging' },
	{ kind: 'supply', title: 'Supplies' }
];

export const load: PageServerLoad = () =>
	runExclusive(async () => {
		const db = getDb();
		// An item short for an order or event and below its minimum is listed once, under those.
		const { lines, forPlans: planned } = await shoppingWithPlans(
			db,
			todayYmd((await getSettings(db))?.timezone ?? 'UTC')
		);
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
		const forPlans = await mapSeq(planned, async (o) => {
			const item = await getItem(db, o.itemId);
			const sug = await suggestPackage(db, o.itemId, o.buyBase);
			const amount = (base: number) =>
				item
					? `${formatQty(fromBase(base, item.displayUnit, item))} ${UNITS[item.displayUnit].label}`
					: `${formatQty(base)} ${o.unitLabel}`;
			// Its minimum adds to what the plans are short: buy the total, and say what they are short.
			const uses = [...o.orders, ...o.events].join(', ');
			const more = o.buyBase > o.shortBase + 1e-9;
			return {
				id: o.itemId,
				name: o.itemName,
				needText: more ? `Need ${amount(o.buyBase)}` : `Short ${amount(o.shortBase)}`,
				forText: [
					more ? `short ${amount(o.shortBase)} for ${uses}` : `for ${uses}`,
					o.alsoMinimum ? `plus its ${amount(o.buyBase - o.shortBase)} minimum` : null
				]
					.filter(Boolean)
					.join(' · '),
				suggestionText: sug ? `Buy ${sug.count} × ${sug.packageLabel}` : null
			};
		});
		return { groups, forPlans };
	});
