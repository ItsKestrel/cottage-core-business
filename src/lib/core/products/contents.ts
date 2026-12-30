import { asc, eq } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { items, productLines as productLinesTable } from '../db/schema';
import { ValidationError } from '../errors';
import { ARCHIVED_NAME, createItem, nameKey } from '../inventory/items';
import { itemCost, madeItemCost, unitsOf } from '../recipes/links';
import { parseAmount } from '../../amount';
import { packCost, type CostLine } from '../../product-cost';
import { UNITS, formatQty, unitsFor, type ItemUnits, type UnitId } from '../../units';
import { mapSeq } from '../async';
import { newId, reuseId } from '../action-scope';

export type ProductLineDraft = {
	key: string;
	kind: 'content' | 'packaging';
	itemId: string;
	amount: string;
	unit: string;
	/** The typed name when a packaging row asks for a new item (itemId is NEW_ITEM). */
	newName?: string;
};

/** The item picker's value for "a new item named newName". */
export const NEW_ITEM = '__new';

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
export async function checkProductLines(
	db: CoreDb,
	productId: string,
	lines: ProductLineDraft[]
): Promise<{
	rows: (typeof productLinesTable.$inferInsert)[];
	newItems: Map<number, { name: string; unit: UnitId }>;
	errors: Record<string, string>;
}> {
	const errors: Record<string, string> = {};
	const rows: (typeof productLinesTable.$inferInsert)[] = [];
	// Row index -> the packaging item to create for it at save time.
	const newItems = new Map<number, { name: string; unit: UnitId }>();
	for (const [i, l] of lines.entries()) {
		const kind = l.kind === 'packaging' ? 'packaging' : 'content';
		const allowed = kind === 'content' ? CONTENT_KINDS : PACKAGING_KINDS;
		const unitOk = Object.hasOwn(UNITS, l.unit);
		let itemId: string | null = null;
		let newItem: { name: string; unit: UnitId } | null = null;
		if (l.itemId === NEW_ITEM && kind === 'packaging') {
			const name = (l.newName ?? '').trim().replace(/\s+/g, ' ');
			const existing = name
				? await db
						.select()
						.from(items)
						.where(eq(items.nameKey, nameKey(name)))
						.get()
				: undefined;
			if (!name) errors[`lines.${i}.item`] = 'Enter a name for the new item';
			else if (name.length > 80) errors[`lines.${i}.item`] = 'Name must be 1 to 80 characters';
			else if (existing?.archivedAt != null) errors[`lines.${i}.item`] = ARCHIVED_NAME;
			else if (existing && !allowed.includes(existing.kind))
				errors[`lines.${i}.item`] = 'Choose an item';
			else if (existing) {
				itemId = existing.id;
				reuseId('item', existing.nameKey, existing.id);
			} else if (unitOk && UNITS[l.unit as UnitId].dimension === 'batch')
				errors[`lines.${i}.unit`] = 'Choose a unit';
			else newItem = { name, unit: (unitOk ? l.unit : 'each') as UnitId };
		} else {
			const item =
				l.itemId && l.itemId !== NEW_ITEM
					? await db.select().from(items).where(eq(items.id, l.itemId)).get()
					: undefined;
			if (!item || !allowed.includes(item.kind)) errors[`lines.${i}.item`] = 'Choose an item';
			else itemId = item.id;
		}
		const qty = parseAmount(String(l.amount ?? ''));
		if (qty === null || !(qty > 0)) errors[`lines.${i}.amount`] = 'Enter an amount above 0';
		if (!unitOk) errors[`lines.${i}.unit`] = 'Choose a unit';
		if ((itemId || newItem) && qty !== null && qty > 0 && unitOk) {
			if (newItem) newItems.set(rows.length, newItem);
			rows.push({
				id: newId('product-line'),
				productId,
				position: i,
				kind,
				itemId: itemId ?? '',
				qty,
				unit: l.unit
			});
		}
	}
	return { rows, newItems, errors };
}

/** Replaces a product's contents and packaging lines in one transaction. */
export async function saveProductLines(
	db: CoreDb,
	productId: string,
	lines: ProductLineDraft[]
): Promise<void> {
	const { rows, newItems, errors } = await checkProductLines(db, productId, lines);
	if (Object.keys(errors).length) throw new ValidationError(errors);
	await withTransaction(db, async (t) => {
		// A name typed on two rows makes one item.
		const created = new Map<string, string>();
		for (const [row, n] of newItems) {
			const key = nameKey(n.name);
			let id = created.get(key);
			if (!id) {
				const dimension = UNITS[n.unit].dimension;
				id = (
					await createItem(t, {
						name: n.name,
						kind: 'packaging',
						dimension,
						displayUnit: dimension === 'count' ? 'each' : n.unit,
						category: null
					})
				).id;
				created.set(key, id);
			}
			rows[row].itemId = id;
		}
		await t.delete(productLinesTable).where(eq(productLinesTable.productId, productId)).run();
		if (rows.length) await t.insert(productLinesTable).values(rows).run();
	});
}

async function lineRows(db: CoreDb, productId: string) {
	return await db
		.select({ line: productLinesTable, item: items })
		.from(productLinesTable)
		.innerJoin(items, eq(items.id, productLinesTable.itemId))
		.where(eq(productLinesTable.productId, productId))
		.orderBy(asc(productLinesTable.kind), asc(productLinesTable.position))
		.all();
}

/** A product's lines with item names and the amount as typed text, contents before packaging. */
export async function productLines(db: CoreDb, productId: string): Promise<ProductLine[]> {
	return (await lineRows(db, productId)).map(({ line, item }) => ({
		id: line.id,
		kind: line.kind,
		itemId: item.id,
		itemName: item.name,
		qty: line.qty,
		amountText: formatQty(line.qty),
		unit: line.unit as UnitId
	}));
}

async function costLinesOf(db: CoreDb, productId: string): Promise<CostLine[]> {
	return await mapSeq(await lineRows(db, productId), async ({ line, item }) => {
		const cost =
			line.kind === 'content' ? await madeItemCost(db, item.id) : await itemCost(db, item);
		return {
			key: line.id,
			kind: line.kind,
			qty: line.qty,
			unit: line.unit as UnitId,
			units: unitsOf(item),
			centsPerBase: cost.centsPerBase,
			costIncomplete: cost.incomplete
		};
	});
}

/**
 * Cost of one pack: contents at the made items' cost, packaging at its average cost. Null when
 * there are no content lines. Incomplete when a line has no cost or can't convert its unit.
 */
export async function productCost(
	db: CoreDb,
	productId: string
): Promise<{ centsPerPack: number; incomplete: boolean } | null> {
	const cost = packCost(await costLinesOf(db, productId));
	return cost && { centsPerPack: cost.cents, incomplete: cost.incomplete };
}

/** Each saved line's cost in cents, null when that line is incomplete. Empty when the pack has no cost. */
export async function productCostLines(
	db: CoreDb,
	productId: string
): Promise<{ lineId: string; cents: number | null }[]> {
	const cost = packCost(await costLinesOf(db, productId));
	return cost ? cost.lines.map((l) => ({ lineId: l.key, cents: l.cents })) : [];
}

export type LineChoice = {
	id: string;
	name: string;
	archived: boolean;
	displayUnit: UnitId;
	unitOptions: { id: UnitId; label: string }[];
	units: ItemUnits;
	centsPerBase: number;
	costIncomplete: boolean;
};

/** What the product form's item cells offer: made items for contents, packaging and supplies for packaging. */
export async function lineChoices(db: CoreDb): Promise<{
	contentChoices: LineChoice[];
	packagingChoices: LineChoice[];
}> {
	const all = await db.select().from(items).all();
	const toChoice = async (i: (typeof all)[number]): Promise<LineChoice> => {
		const cost = i.kind === 'made' ? await madeItemCost(db, i.id) : await itemCost(db, i);
		return {
			id: i.id,
			name: i.name,
			archived: i.archivedAt !== null,
			displayUnit: i.displayUnit as UnitId,
			unitOptions: unitsFor(unitsOf(i)).map((u) => ({ id: u, label: UNITS[u].label })),
			units: unitsOf(i),
			centsPerBase: cost.centsPerBase,
			costIncomplete: cost.incomplete
		};
	};
	return {
		contentChoices: await mapSeq(
			all.filter((i) => CONTENT_KINDS.includes(i.kind)),
			toChoice
		),
		packagingChoices: await mapSeq(
			all.filter((i) => PACKAGING_KINDS.includes(i.kind)),
			toChoice
		)
	};
}
