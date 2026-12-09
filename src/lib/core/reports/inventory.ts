import { and, asc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, lots, products } from '../db/schema';
import { UNITS, formatQty, fromBase, type UnitId } from '../../units';
import { lotAmountText } from '../../lot-amount';

export type ValueRow = {
	id: string;
	name: string;
	qtyText: string;
	valueCents: number;
	href: string;
	/** Stock or a lot with no cost yet: counted as 0. */
	unpriced?: boolean;
};

export type ValueGroup = {
	label: string;
	totalCents: number;
	rows: ValueRow[];
};

const group = (label: string, rows: ValueRow[]): ValueGroup => ({
	label,
	rows,
	totalCents: rows.reduce((sum, r) => sum + r.valueCents, 0)
});

const byValueThenName = (a: ValueRow, b: ValueRow) =>
	b.valueCents - a.valueCents || a.name.localeCompare(b.name, 'en');

/** What is on the shelf right now, at cost. Not period based. */
export async function inventoryValue(
	db: CoreDb
): Promise<{ totalCents: number; groups: ValueGroup[] }> {
	const stock: ValueRow[] = (
		await db
			.select()
			.from(items)
			// Archived items still on the shelf count, as archived products do.
			.where(and(ne(items.kind, 'made'), gt(items.onHandBase, 0), eq(items.untracked, false)))
			.orderBy(asc(items.name))
			.all()
	)
		.map((i) => {
			const unit = i.displayUnit as UnitId;
			return {
				id: i.id,
				name: i.name,
				qtyText: `${formatQty(fromBase(i.onHandBase, unit, i))} ${UNITS[unit].label}`,
				valueCents: Math.round(i.onHandBase * i.avgCostCentsPerBase),
				href: `/inventory/${i.id}`,
				...(i.avgCostCentsPerBase > 0 || i.noCost ? {} : { unpriced: true })
			};
		})
		.sort(byValueThenName);

	const waiting: ValueRow[] = (
		await db
			.select()
			.from(lots)
			.innerJoin(items, eq(items.id, lots.itemId))
			.where(
				and(
					eq(lots.status, 'open'),
					isNull(lots.voidedAt),
					gt(lots.remainingBase, 0),
					eq(items.untracked, false)
				)
			)
			.orderBy(asc(lots.itemName), asc(lots.occurredAt))
			.all()
	)
		.map(({ lots: l }) => ({
			id: l.id,
			name: l.itemName,
			qtyText: lotAmountText(l.remainingBase, l.unitLabel),
			valueCents: Math.round(l.remainingBase * (l.unitCostCents ?? 0)),
			href: `/inventory/${l.itemId}`,
			...(l.unitCostCents === null ? { unpriced: true } : {})
		}))
		.sort(byValueThenName);

	const goods = await db.select().from(products).orderBy(asc(products.name)).all();
	const finished = (qty: (p: (typeof goods)[number]) => number): ValueRow[] =>
		goods
			.filter((p) => qty(p) > 0)
			.map((p) => ({
				id: p.id,
				name: p.name,
				qtyText: String(qty(p)),
				valueCents: Math.round(qty(p) * p.avgCostCents),
				href: `/products/${p.id}`
			}))
			.sort(byValueThenName);

	const groups = [
		group('Ingredients & packaging', stock),
		group('Prep kits & made items waiting', waiting),
		group(
			'Finished goods: fresh',
			finished((p) => p.freshQty)
		),
		group(
			'Finished goods: frozen',
			finished((p) => p.frozenQty)
		)
	];
	return { totalCents: groups.reduce((sum, g) => sum + g.totalCents, 0), groups };
}
