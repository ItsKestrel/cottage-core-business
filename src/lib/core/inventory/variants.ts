import { and, asc, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { items, itemVariants } from '../db/schema';
import { ValidationError } from '../errors';
import { nameKey } from '../../name-key';
import { formatQty, fromBase, toBase, UNITS, type UnitId } from '../../units';
import type { Item } from './items';
import { variantUnits } from '../../variants';
import { clock, newId } from '../action-scope';

export type Variant = {
	id: string;
	itemId: string;
	name: string;
	dimension: 'mass' | 'volume' | 'count';
	unit: UnitId;
	countLabel: string | null;
	/** Variant base units one parent base unit gives. */
	yieldBase: number;
	needsYield: boolean;
	archived: boolean;
};

export type VariantInput = {
	name: string;
	unit: UnitId;
	countLabel?: string | null;
	/** How much of `unit` one of the parent's display unit gives. */
	gives: number;
};

export const VARIANT_NAME_TAKEN = 'A variant with this name already exists';

/**
 * Why a name is taken by a variant, or null when no variant has it. An archived one says where to
 * restore it, since it shows only on its item's page.
 */
export async function variantNameTaken(
	db: CoreDb,
	name: string,
	exceptId: string | null
): Promise<string | null> {
	const v = await db
		.select({ id: itemVariants.id, archivedAt: itemVariants.archivedAt, parent: items.name })
		.from(itemVariants)
		.innerJoin(items, eq(items.id, itemVariants.itemId))
		.where(eq(itemVariants.nameKey, nameKey(name)))
		.get();
	if (!v || v.id === exceptId) return null;
	return v.archivedAt === null
		? VARIANT_NAME_TAKEN
		: `An archived variant has this name - restore it on ${v.parent}'s page`;
}

type Row = typeof itemVariants.$inferSelect;

function toVariant(r: Row): Variant {
	return {
		id: r.id,
		itemId: r.itemId,
		name: r.name,
		dimension: r.dimension,
		unit: r.unit as UnitId,
		countLabel: r.countLabel,
		yieldBase: r.yieldBase,
		needsYield: r.needsYield,
		archived: r.archivedAt !== null
	};
}

/** Validates input against the parent and returns the row values to store. */
async function prepare(
	db: CoreDb,
	parentId: string,
	input: VariantInput,
	existingId: string | null
) {
	const parent = await db.select().from(items).where(eq(items.id, parentId)).get();
	if (!parent) throw new ValidationError({ item: 'Item not found' });
	if (parent.kind !== 'ingredient')
		throw new ValidationError({ item: 'Only ingredients have variants' });

	const errors: Record<string, string> = {};
	const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
	if (name.length < 1 || name.length > 80) errors.name = 'Name must be 1 to 80 characters';
	else {
		const key = nameKey(name);
		if (await db.select({ id: items.id }).from(items).where(eq(items.nameKey, key)).get())
			errors.name = 'An item with this name already exists';
		else {
			const taken = await variantNameTaken(db, name, existingId);
			if (taken) errors.name = taken;
		}
	}

	const unit = UNITS[input.unit as UnitId];
	const dimension = unit?.dimension;
	if (!unit || dimension === 'batch') errors.unit = 'Choose a unit';
	if (!(typeof input.gives === 'number' && Number.isFinite(input.gives) && input.gives > 0))
		errors.gives = 'Must be greater than 0';
	if (Object.keys(errors).length) throw new ValidationError(errors);

	const d = dimension as Variant['dimension'];
	const parentPerDisplay = toBase(1, parent.displayUnit as UnitId, parent);
	return {
		name,
		nameKey: nameKey(name),
		dimension: d,
		unit: input.unit,
		countLabel: d === 'count' ? input.countLabel?.trim() || null : null,
		yieldBase: toBase(input.gives, input.unit, variantUnits({ dimension: d })) / parentPerDisplay,
		needsYield: false
	};
}

/** How much of the variant one of its item's display unit gives, as typed. */
export const givesText = (v: Variant, item: Item): string =>
	formatQty(fromBase(v.yieldBase * toBase(1, item.displayUnit, item), v.unit, variantUnits(v)));

export async function getVariant(db: CoreDb, id: string): Promise<Variant | null> {
	const row = await db.select().from(itemVariants).where(eq(itemVariants.id, id)).get();
	return row ? toVariant(row) : null;
}

export async function listVariants(
	db: CoreDb,
	itemId: string,
	opts: { includeArchived?: boolean } = {}
): Promise<Variant[]> {
	return (
		await db
			.select()
			.from(itemVariants)
			.where(
				and(
					eq(itemVariants.itemId, itemId),
					opts.includeArchived ? undefined : isNull(itemVariants.archivedAt)
				)
			)
			.orderBy(asc(itemVariants.createdAt), asc(itemVariants.name))
			.all()
	).map(toVariant);
}

export async function createVariant(
	db: CoreDb,
	itemId: string,
	input: VariantInput
): Promise<Variant> {
	const values = await prepare(db, itemId, input, null);
	const id = newId('item-variant');
	await db
		.insert(itemVariants)
		.values({ id, itemId, ...values, createdAt: clock() })
		.run();
	return (await getVariant(db, id))!;
}

/** Renames it or changes its unit or yield; entering the yield clears "needs yield". */
export async function updateVariant(db: CoreDb, id: string, input: VariantInput): Promise<Variant> {
	const current = await getVariant(db, id);
	if (!current) throw new ValidationError({ item: 'Variant not found' });
	const values = await prepare(db, current.itemId, input, id);
	await db.update(itemVariants).set(values).where(eq(itemVariants.id, id)).run();
	return (await getVariant(db, id))!;
}

export async function restoreVariant(db: CoreDb, id: string): Promise<void> {
	await db.update(itemVariants).set({ archivedAt: null }).where(eq(itemVariants.id, id)).run();
}

export async function archiveVariant(db: CoreDb, id: string): Promise<void> {
	await db
		.update(itemVariants)
		.set({ archivedAt: clock() })
		.where(and(eq(itemVariants.id, id), isNull(itemVariants.archivedAt)))
		.run();
}
