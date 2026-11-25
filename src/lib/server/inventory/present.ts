import { UNITS, fromBase, formatQty, toBase, type UnitId } from '../../units';
import { formatUnitPrice } from '../../money';
import { qtyEpsilon, type Item, type ItemKind } from './items';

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
	isNegative: boolean;
	archived: boolean;
};

const LOCALE = 'en-US';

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
		onHandText: qty(item.onHandBase),
		minimumText: item.minimumBase === null ? null : qty(item.minimumBase),
		costText: `${formatUnitPrice(item.avgCostCentsPerBase * toBase(1, unit, item), currency, LOCALE)} / ${label}`,
		isLow: item.isLow,
		isNegative: item.onHandBase < -qtyEpsilon(item.minimumBase),
		archived: item.archived
	};
}
