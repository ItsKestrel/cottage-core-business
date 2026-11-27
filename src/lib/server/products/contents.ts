import { asc, eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { items, productLines as productLinesTable } from '../db/schema';
import { ValidationError } from '../errors';
import { madeItemCost, unitsOf } from '../recipes/links';
import { parseAmount } from '../../amount';
import { qtyBaseOf } from '../../recipe-cost';
import { UNITS, formatQty, unitsFor, type UnitId } from '../../units';

export type ProductLineDraft = {
	key: string;
	kind: 'content' | 'packaging';
	itemId: string;
	amount: string;
	unit: string;
};

export type ProductLine = {
	id: string;
	kind: 'content' | 'packaging';
	itemId: string;
	itemName: string;
	qty: number;
	amountText: string;
	unit: UnitId;
};

const CONTENT_KINDS = ['made'];
const PACKAGING_KINDS = ['packaging', 'supply'];

/** Checks line drafts, returning the rows to store and the errors keyed `lines.<i>.<field>`. */
export function checkProductLines(
	db: AppDb,
	productId: string,
	lines: ProductLineDraft[]
): { rows: (typeof productLinesTable.$inferInsert)[]; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	const rows: (typeof productLinesTable.$inferInsert)[] = [];
	lines.forEach((l, i) => {
		const kind = l.kind === 'packaging' ? 'packaging' : 'content';
		const item = l.itemId ? db.select().from(items).where(eq(items.id, l.itemId)).get() : undefined;
		const allowed = kind === 'content' ? CONTENT_KINDS : PACKAGING_KINDS;
		if (!item || !allowed.includes(item.kind)) errors[`lines.${i}.item`] = 'Choose an item';
		const qty = parseAmount(String(l.amount ?? ''));
		if (qty === null || !(qty > 0)) errors[`lines.${i}.amount`] = 'Enter an amount above 0';
		if (!Object.hasOwn(UNITS, l.unit)) errors[`lines.${i}.unit`] = 'Choose a unit';
		if (item && qty !== null && qty > 0 && Object.hasOwn(UNITS, l.unit))
			rows.push({
				id: crypto.randomUUID(),
				productId,
				position: i,
				kind,
				itemId: item.id,
				qty,
				unit: l.unit
			});
	});
	return { rows, errors };
}

/** Replaces a product's contents and packaging lines in one transaction. */
export function saveProductLines(db: AppDb, productId: string, lines: ProductLineDraft[]): void {
	const { rows, errors } = checkProductLines(db, productId, lines);
	if (Object.keys(errors).length) throw new ValidationError(errors);
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		t.delete(productLinesTable).where(eq(productLinesTable.productId, productId)).run();
		if (rows.length) t.insert(productLinesTable).values(rows).run();
	});
}

function lineRows(db: AppDb, productId: string) {
	return db
		.select({ line: productLinesTable, item: items })
		.from(productLinesTable)
		.innerJoin(items, eq(items.id, productLinesTable.itemId))
		.where(eq(productLinesTable.productId, productId))
		.orderBy(asc(productLinesTable.kind), asc(productLinesTable.position))
		.all();
}

/** A product's lines with item names and the amount as typed text, contents before packaging. */
export function productLines(db: AppDb, productId: string): ProductLine[] {
	return lineRows(db, productId).map(({ line, item }) => ({
		id: line.id,
		kind: line.kind,
		itemId: item.id,
		itemName: item.name,
		qty: line.qty,
		amountText: formatQty(line.qty),
		unit: line.unit as UnitId
	}));
}

/**
 * Cost of one pack: contents at the made items' cost, packaging at its average cost. Null when
 * there are no content lines. Incomplete when a line has no cost or can't convert its unit.
 */
export function productCost(
	db: AppDb,
	productId: string
): { centsPerPack: number; incomplete: boolean } | null {
	const rows = lineRows(db, productId);
	if (!rows.some((r) => r.line.kind === 'content')) return null;
	let cents = 0;
	let incomplete = false;
	for (const { line, item } of rows) {
		const base = qtyBaseOf(line.qty, line.unit as UnitId, unitsOf(item));
		const cost =
			line.kind === 'content'
				? madeItemCost(db, item.id)
				: { centsPerBase: item.avgCostCentsPerBase, incomplete: !(item.avgCostCentsPerBase > 0) };
		if (base === null || cost.incomplete || !(cost.centsPerBase > 0)) incomplete = true;
		if (base !== null) cents += base * cost.centsPerBase;
	}
	return { centsPerPack: cents, incomplete };
}

export type LineChoice = {
	id: string;
	name: string;
	archived: boolean;
	displayUnit: UnitId;
	unitOptions: { id: UnitId; label: string }[];
};

/** What the product form's item cells offer: made items for contents, packaging and supplies for packaging. */
export function lineChoices(db: AppDb): {
	contentChoices: LineChoice[];
	packagingChoices: LineChoice[];
} {
	const all = db.select().from(items).all();
	const toChoice = (i: (typeof all)[number]): LineChoice => ({
		id: i.id,
		name: i.name,
		archived: i.archivedAt !== null,
		displayUnit: i.displayUnit as UnitId,
		unitOptions: unitsFor(unitsOf(i)).map((u) => ({ id: u, label: UNITS[u].label }))
	});
	return {
		contentChoices: all.filter((i) => CONTENT_KINDS.includes(i.kind)).map(toChoice),
		packagingChoices: all.filter((i) => PACKAGING_KINDS.includes(i.kind)).map(toChoice)
	};
}
