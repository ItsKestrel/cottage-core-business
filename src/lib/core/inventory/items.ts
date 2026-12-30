import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import { items, itemVariants, packages, recipeStages, stockMovements } from '../db/schema';
import { ValidationError } from '../errors';
import { recomputeItem } from './ledger';
import { cascadeCosts } from '../kitchen/cascade';
import { canChangeMeasure } from './measure';
import { variantNameTaken } from './variants';
import { nameKey } from '../../name-key';
import {
	UNITS,
	UnitConversionError,
	formatQty,
	toBase,
	unitsFor,
	type Dimension,
	type UnitId
} from '../../units';
import { clock, newId } from '../action-scope';

export type ItemKind = 'ingredient' | 'packaging' | 'supply' | 'made';

/** Kinds that are bought, as opposed to made in-house. */
export type BoughtKind = Exclude<ItemKind, 'made'>;

export type Item = {
	id: string;
	name: string;
	kind: ItemKind;
	category: string | null;
	dimension: Dimension;
	displayUnit: UnitId;
	gramsPerMl: number | null;
	gramsPerEach: number | null;
	/** Made items: base units in one batch. */
	basePerBatch: number | null;
	/** Noun for count made items ("cookie"), shown instead of "each". */
	countLabel: string | null;
	/** The recipe stage that stores this made item, or null. */
	producingStageId: string | null;
	minimumBase: number | null;
	onHandBase: number;
	avgCostCentsPerBase: number;
	isLow: boolean;
	archived: boolean;
	/** Per-item cost window (1 to 10), or null to use the business setting. */
	costWindow: number | null;
	/** Set when the measure changed without a conversion and stock hasn't been counted since. */
	needsCountAt: number | null;
	/** Counts as $0 in every cost. */
	noCost: boolean;
	/** Left off counts, low stock, shopping and inventory value. */
	untracked: boolean;
};

export type ItemInput = {
	name: string;
	kind: ItemKind;
	category?: string | null;
	dimension: Dimension;
	displayUnit: UnitId;
	gramsPerMl?: number | null;
	gramsPerEach?: number | null;
	basePerBatch?: number | null;
	countLabel?: string | null;
	minimum?: number | null;
	costWindow?: number | null;
	noCost?: boolean;
	untracked?: boolean;
};

export type Package = {
	id: string;
	itemId: string;
	label: string;
	sizeBase: number;
	archived: boolean;
	/** The measure changed without a conversion, so this package's size must be entered again. */
	needsSize: boolean;
};

const KINDS: ItemKind[] = ['ingredient', 'packaging', 'supply', 'made'];
const DIMENSIONS: Dimension[] = ['mass', 'volume', 'count', 'batch'];

export const MADE_NO_PACKAGES = 'Made items have no packages';

export const ARCHIVED_NAME = 'An archived item has this name - restore it from Archived';

export { nameKey };

type Row = typeof items.$inferSelect;

/** Tolerance for float noise from unit conversions, scaled to the minimum. */
export function qtyEpsilon(minimumBase: number | null): number {
	return 1e-9 * Math.max(1, Math.abs(minimumBase ?? 0));
}

/** Below the minimum by more than float noise. */
export function isBelowMinimum(onHandBase: number, minimumBase: number | null): boolean {
	return minimumBase !== null && onHandBase < minimumBase - qtyEpsilon(minimumBase);
}

/** The stage storing each made item, by item id. */
async function producingStages(db: CoreDb, itemId?: string): Promise<Map<string, string>> {
	const rows = await db
		.select({ id: recipeStages.id, itemId: recipeStages.outputItemId })
		.from(recipeStages)
		.where(itemId ? eq(recipeStages.outputItemId, itemId) : isNotNull(recipeStages.outputItemId))
		.all();
	return new Map(rows.map((r) => [r.itemId!, r.id]));
}

function toItem(r: Row, producing: Map<string, string>): Item {
	return {
		id: r.id,
		name: r.name,
		kind: r.kind,
		category: r.category,
		dimension: r.dimension,
		displayUnit: r.displayUnit as UnitId,
		gramsPerMl: r.gramsPerMl,
		gramsPerEach: r.gramsPerEach,
		basePerBatch: r.basePerBatch,
		countLabel: r.countLabel,
		producingStageId: producing.get(r.id) ?? null,
		minimumBase: r.minimumBase,
		onHandBase: r.onHandBase,
		avgCostCentsPerBase: r.avgCostCentsPerBase,
		isLow: !r.untracked && isBelowMinimum(r.onHandBase, r.minimumBase),
		archived: r.archivedAt !== null,
		costWindow: r.costWindow,
		needsCountAt: r.needsCountAt,
		noCost: r.noCost,
		untracked: r.untracked
	};
}

const positiveOrNull = (v: number | null | undefined) =>
	v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v > 0);

/** Validates input and returns the row values to store (without id/timestamps). */
async function prepare(db: CoreDb, input: ItemInput, existingId: string | null) {
	const errors: Record<string, string> = {};

	const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
	if (name.length < 1 || name.length > 80) errors.name = 'Name must be 1 to 80 characters';
	else {
		const dupe = await db
			.select({ id: items.id, archivedAt: items.archivedAt })
			.from(items)
			.where(eq(items.nameKey, nameKey(name)))
			.get();
		if (dupe && dupe.id !== existingId)
			errors.name =
				dupe.archivedAt !== null ? ARCHIVED_NAME : 'An item with this name already exists';
		else {
			const taken = await variantNameTaken(db, name, null);
			if (taken) errors.name = taken;
		}
	}

	if (!KINDS.includes(input.kind)) errors.kind = 'Choose ingredient, packaging, supply or made';
	if (!DIMENSIONS.includes(input.dimension)) errors.dimension = 'Choose how this item is measured';

	const gramsPerMl = input.gramsPerMl ?? null;
	const gramsPerEach = input.gramsPerEach ?? null;
	if (!positiveOrNull(gramsPerMl)) errors.gramsPerMl = 'Must be greater than 0';
	if (!positiveOrNull(gramsPerEach)) errors.gramsPerEach = 'Must be greater than 0';

	const basePerBatch = input.dimension === 'batch' ? 1 : (input.basePerBatch ?? null);
	if (!positiveOrNull(basePerBatch)) errors.basePerBatch = 'Must be greater than 0';
	const countLabel = input.countLabel?.trim() || null;

	const minimum = input.minimum ?? null;
	if (
		minimum !== null &&
		!(typeof minimum === 'number' && Number.isFinite(minimum) && minimum >= 0)
	)
		errors.minimum = 'Minimum must be 0 or more';

	const costWindow = input.costWindow ?? null;
	if (
		costWindow !== null &&
		!(
			typeof costWindow === 'number' &&
			Number.isInteger(costWindow) &&
			costWindow >= 1 &&
			costWindow <= 10
		)
	)
		errors.costWindow = 'Cost window must be a whole number from 1 to 10';

	let minimumBase: number | null = null;
	if (!errors.dimension && !errors.gramsPerMl && !errors.gramsPerEach && !errors.basePerBatch) {
		const units = { dimension: input.dimension, gramsPerMl, gramsPerEach, basePerBatch };
		if (!Object.hasOwn(UNITS, input.displayUnit)) {
			errors.displayUnit = 'Choose a unit';
		} else if (!unitsFor(units).includes(input.displayUnit)) {
			try {
				toBase(1, input.displayUnit, units);
			} catch (e) {
				if (!(e instanceof UnitConversionError)) throw e;
				errors.displayUnit = e.message;
			}
			errors.displayUnit ??= 'Choose a unit that fits how this item is measured';
		} else if (minimum !== null && !errors.minimum) {
			minimumBase = toBase(minimum, input.displayUnit, units);
		}
	}

	if (Object.keys(errors).length) throw new ValidationError(errors);
	const category = input.category?.trim() || null;
	return {
		name,
		nameKey: nameKey(name),
		kind: input.kind,
		category,
		dimension: input.dimension,
		displayUnit: input.displayUnit,
		gramsPerMl,
		gramsPerEach,
		basePerBatch,
		countLabel,
		minimumBase,
		costWindow,
		noCost: input.noCost === true,
		untracked: input.untracked === true
	};
}

export async function getItem(db: CoreDb, id: string): Promise<Item | null> {
	const row = await db.select().from(items).where(eq(items.id, id)).get();
	return row ? toItem(row, await producingStages(db, id)) : null;
}

/** The item (archived or not) whose name matches, ignoring case and spacing. */
export async function findItemByName(db: CoreDb, name: string): Promise<Item | null> {
	const row = await db
		.select()
		.from(items)
		.where(eq(items.nameKey, nameKey(name)))
		.get();
	return row ? toItem(row, await producingStages(db, row.id)) : null;
}

export async function createItem(db: CoreDb, input: ItemInput): Promise<Item> {
	const values = await prepare(db, input, null);
	const id = newId('item', values.nameKey);
	await db
		.insert(items)
		.values({ id, ...values, createdAt: clock() })
		.run();
	return (await getItem(db, id))!;
}

const USE_CHANGE_MEASURE = 'Use Change measure to switch how this item is measured.';

/** Made items and batches never change how they're measured; other items switch with Change measure. */
export async function isDimensionLocked(db: CoreDb, id: string): Promise<boolean> {
	const item = await db
		.select({ kind: items.kind, dimension: items.dimension })
		.from(items)
		.where(eq(items.id, id))
		.get();
	return !!item && !canChangeMeasure(item);
}

/**
 * Ledger rows and package sizes are stored in the base unit, so once either exists a switch has
 * to convert them (Change measure); before that, Save can change the dimension.
 */
export async function hasStockOrPackages(db: CoreDb, id: string): Promise<boolean> {
	const moved = await db
		.select({ id: stockMovements.id })
		.from(stockMovements)
		.where(eq(stockMovements.itemId, id))
		.get();
	const packaged = await db
		.select({ id: packages.id })
		.from(packages)
		.where(eq(packages.itemId, id))
		.get();
	return !!(moved || packaged);
}

export async function updateItem(db: CoreDb, id: string, input: ItemInput): Promise<Item> {
	const current = await db.select().from(items).where(eq(items.id, id)).get();
	if (!current) throw new ValidationError({ item: 'Item not found' });
	// A caller that doesn't mention a switch (an import, say) leaves it as it is.
	const values = await prepare(
		db,
		{
			...input,
			noCost: input.noCost ?? current.noCost,
			untracked: input.untracked ?? current.untracked
		},
		id
	);
	// Also guards a stale form from another tab undoing a switch made since it loaded.
	if (values.dimension !== current.dimension && (await hasStockOrPackages(db, id)))
		throw new ValidationError({ dimension: USE_CHANGE_MEASURE });
	await withTransaction(db, async (tx) => {
		await tx.update(items).set(values).where(eq(items.id, id)).run();
		// A yield is per base unit of the item, which a new measure changes: ask for it again.
		if (values.dimension !== current.dimension)
			await tx
				.update(itemVariants)
				.set({ needsYield: true })
				.where(eq(itemVariants.itemId, id))
				.run();
		if (values.costWindow !== current.costWindow || values.noCost !== current.noCost)
			await recomputeItem(tx, id);
		// No cost applies to every cost, past ones too: re-cost what used the item from the start.
		if (values.noCost !== current.noCost)
			await cascadeCosts(tx, [id], 0, [], new Map([[id, current.noCost]]));
	});
	return (await getItem(db, id))!;
}

export async function listItems(
	db: CoreDb,
	opts: {
		kind?: ItemKind;
		search?: string;
		includeArchived?: boolean;
		archivedOnly?: boolean;
		/** Untracked items: left out, the only ones, or listed with the rest (the default). */
		untracked?: 'hide' | 'only' | 'include';
	} = {}
): Promise<Item[]> {
	const conds = [];
	if (opts.kind) conds.push(eq(items.kind, opts.kind));
	if (opts.untracked === 'hide') conds.push(eq(items.untracked, false));
	else if (opts.untracked === 'only') conds.push(eq(items.untracked, true));
	if (opts.archivedOnly) conds.push(isNotNull(items.archivedAt));
	else if (!opts.includeArchived) conds.push(isNull(items.archivedAt));
	const producing = await producingStages(db);
	let list = (
		await db
			.select()
			.from(items)
			.where(conds.length ? and(...conds) : undefined)
			.all()
	).map((r) => toItem(r, producing));
	const q = opts.search?.trim().toLowerCase();
	if (q) {
		list = list.filter(
			(i) => i.name.toLowerCase().includes(q) || (i.category ?? '').toLowerCase().includes(q)
		);
	}
	return list.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en'));
}

export async function listCategories(db: CoreDb): Promise<string[]> {
	const rows = await db.selectDistinct({ category: items.category }).from(items).all();
	return rows
		.map((r) => r.category)
		.filter((c): c is string => !!c)
		.sort((a, b) => a.localeCompare(b, 'en'));
}

/** Archives the item and its variants, marked with the same moment so a restore finds them. */
export async function archiveItem(db: CoreDb, id: string): Promise<void> {
	// Later than any variant archived on its own, so a restore can tell those apart.
	const last = (
		await db
			.select({ at: sql<number | null>`max(${itemVariants.archivedAt})` })
			.from(itemVariants)
			.where(eq(itemVariants.itemId, id))
			.get()
	)?.at;
	const at = Math.max(clock(), (last ?? 0) + 1);
	await withTransaction(db, async (tx) => {
		await tx.update(items).set({ archivedAt: at }).where(eq(items.id, id)).run();
		await tx
			.update(itemVariants)
			.set({ archivedAt: at })
			.where(and(eq(itemVariants.itemId, id), isNull(itemVariants.archivedAt)))
			.run();
	});
}

/** Restores the item and the variants archived with it; one archived on its own stays so. */
export async function restoreItem(db: CoreDb, id: string): Promise<void> {
	const row = await db.select({ at: items.archivedAt }).from(items).where(eq(items.id, id)).get();
	await withTransaction(db, async (tx) => {
		await tx.update(items).set({ archivedAt: null }).where(eq(items.id, id)).run();
		if (row?.at != null)
			await tx
				.update(itemVariants)
				.set({ archivedAt: null })
				.where(and(eq(itemVariants.itemId, id), eq(itemVariants.archivedAt, row.at)))
				.run();
	});
}

function toPackage(r: typeof packages.$inferSelect): Package {
	return {
		id: r.id,
		itemId: r.itemId,
		label: r.label,
		sizeBase: r.sizeBase,
		archived: r.archivedAt !== null,
		needsSize: r.needsSize
	};
}

/** A label addPackage made from the size ("250 ml"), as opposed to one the owner typed. */
export function isAutoLabel(label: string): boolean {
	const m = /^\d[\d,]*(?:\.\d+)? (.+)$/.exec(label);
	return !!m && Object.values(UNITS).some((u) => u.label === m[1]);
}

/** Saves the size of a package that needed re-entering after a measure change, and clears the flag. */
export async function setPackageSize(
	db: CoreDb,
	packageId: string,
	input: { size: number; unit: UnitId }
): Promise<void> {
	const pkg = await db.select().from(packages).where(eq(packages.id, packageId)).get();
	if (!pkg) throw new ValidationError({ id: 'Not found' });
	if (!pkg.needsSize)
		throw new ValidationError({ id: "This package's size doesn't need entering" });
	const item = (await db.select().from(items).where(eq(items.id, pkg.itemId)).get())!;
	if (!(typeof input.size === 'number' && Number.isFinite(input.size) && input.size > 0))
		throw new ValidationError({ size: 'Size must be greater than 0' });
	if (!Object.hasOwn(UNITS, input.unit)) throw new ValidationError({ unit: 'Choose a unit' });
	let sizeBase: number;
	try {
		sizeBase = toBase(input.size, input.unit, item);
	} catch (e) {
		if (!(e instanceof UnitConversionError)) throw e;
		throw new ValidationError({ unit: e.message });
	}
	// A label made from the old size would contradict the new one; typed labels stay.
	const label = isAutoLabel(pkg.label)
		? `${formatQty(input.size)} ${UNITS[input.unit].label}`
		: pkg.label;
	await db
		.update(packages)
		.set({ sizeBase, label, needsSize: false })
		.where(eq(packages.id, packageId))
		.run();
}

export async function addPackage(
	db: CoreDb,
	itemId: string,
	input: { size: number; unit: UnitId; label?: string }
): Promise<Package> {
	const item = await db.select().from(items).where(eq(items.id, itemId)).get();
	if (!item) throw new ValidationError({ item: 'Item not found' });
	if (item.kind === 'made') throw new ValidationError({ item: MADE_NO_PACKAGES });
	const errors: Record<string, string> = {};
	if (!(typeof input.size === 'number' && Number.isFinite(input.size) && input.size > 0))
		errors.size = 'Size must be greater than 0';
	let sizeBase = 0;
	if (!Object.hasOwn(UNITS, input.unit)) errors.unit = 'Choose a unit';
	else {
		try {
			sizeBase = toBase(input.size, input.unit, item);
		} catch (e) {
			if (!(e instanceof UnitConversionError)) throw e;
			errors.unit = e.message;
		}
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);
	const id = newId('package');
	const label = input.label?.trim() || `${formatQty(input.size)} ${UNITS[input.unit].label}`;
	await db.insert(packages).values({ id, itemId, label, sizeBase, createdAt: clock() }).run();
	return toPackage((await db.select().from(packages).where(eq(packages.id, id)).get())!);
}

export async function listPackages(
	db: CoreDb,
	itemId: string,
	opts: { includeArchived?: boolean } = {}
): Promise<Package[]> {
	const where = opts.includeArchived
		? eq(packages.itemId, itemId)
		: and(eq(packages.itemId, itemId), isNull(packages.archivedAt));
	return (await db.select().from(packages).where(where).orderBy(asc(packages.sizeBase)).all()).map(
		toPackage
	);
}

export async function archivePackage(db: CoreDb, id: string): Promise<void> {
	await db.update(packages).set({ archivedAt: clock() }).where(eq(packages.id, id)).run();
}
