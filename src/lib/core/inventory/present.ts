import { UNITS, fromBase, formatQty, toBase, type UnitId } from '../../units';
import { formatUnitPrice } from '../../money';
import { lotAmountText } from '../../lot-amount';
import type { CoreDb } from '../db/types';
import { getItem, qtyEpsilon, type Item, type ItemKind } from './items';

export type ItemView = {
	id: string;
	name: string;
	kind: ItemKind;
	category: string | null;
	displayUnit: UnitId;
	unitLabel: string;
	onHandText: string;
	minimumText: string | null;
	costText: string;
	isLow: boolean;
	untracked: boolean;
	isNegative: boolean;
	/** The measure changed without a conversion and the stock hasn't been counted since. */
	needsCount: boolean;
	archived: boolean;
};

const LOCALE = 'en-US';

/** A made item counted in batches or in a named count ("cookie") reads in that noun. */
function madeLabel(item: Item): string | null {
	if (item.kind !== 'made') return null;
	if (item.dimension === 'batch') return 'batch';
	return item.dimension === 'count' ? item.countLabel : null;
}

export function itemView(item: Item, currency: string): ItemView {
	const unit = item.displayUnit;
	const label = UNITS[unit].label;
	const qty = (base: number) => `${formatQty(fromBase(base, unit, item))} ${label}`;
	return {
		id: item.id,
		name: item.name,
		kind: item.kind,
		category: item.category,
		displayUnit: unit,
		unitLabel: label,
		onHandText: madeLabel(item)
			? lotAmountText(item.onHandBase, madeLabel(item)!)
			: qty(item.onHandBase),
		minimumText: item.minimumBase === null ? null : qty(item.minimumBase),
		costText: item.noCost
			? 'No cost'
			: `${formatUnitPrice(item.avgCostCentsPerBase * toBase(1, unit, item), currency, LOCALE)} / ${label}`,
		isLow: item.isLow,
		untracked: item.untracked,
		isNegative: !item.untracked && item.onHandBase < -qtyEpsilon(item.minimumBase),
		needsCount: item.needsCountAt !== null,
		archived: item.archived
	};
}

/**
 * "Flour is below zero: -5000 g" for each of these items now below zero (made items aside:
 * their lots can't go below zero). A warning after a save, never a refusal.
 */
export async function belowZeroWarnings(db: CoreDb, itemIds: Iterable<string>): Promise<string[]> {
	const out: string[] = [];
	for (const id of itemIds) {
		const item = await getItem(db, id);
		if (
			!item ||
			item.kind === 'made' ||
			item.untracked ||
			!(item.onHandBase < -qtyEpsilon(item.minimumBase))
		)
			continue;
		const qty = formatQty(fromBase(item.onHandBase, item.displayUnit, item));
		out.push(`${item.name} is below zero: ${qty} ${UNITS[item.displayUnit].label}`);
	}
	return out;
}
