import { and, asc, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	expenseLines,
	itemMeasureChanges,
	itemVariants,
	items,
	makeSessionLines,
	packLines,
	packages,
	recipeLines,
	stockMovements
} from '../db/schema';
import { ValidationError } from '../errors';
import { cascadeCosts } from '../kitchen/cascade';
import { latestUnconvertedChange, measureDateText, recomputeItem } from './ledger';
import { UNITS, formatQty, fromBase, unitsFor, type Dimension, type UnitId } from '../../units';
import type { ItemKind } from './items';
import { clock, newId } from '../action-scope';

export { latestUnconvertedChange };

export type MeasureInput = {
	dimension: 'mass' | 'volume' | 'count';
	gramsPerMl?: number | null;
	gramsPerEach?: number | null;
};

type Factors = { gramsPerMl: number | null; gramsPerEach: number | null };

const TARGETS: Dimension[] = ['mass', 'volume', 'count'];

/** The usual unit of each dimension an item can switch to. */
const BASE_UNIT: Record<MeasureInput['dimension'], UnitId> = {
	mass: 'g',
	volume: 'ml',
	count: 'each'
};

const DIMENSION_WORDS: Record<MeasureInput['dimension'], string> = {
	mass: 'weight',
	volume: 'volume',
	count: 'count'
};

/** Plural unit words for the preview's recipe sentence. */
const UNIT_WORDS: Record<UnitId, string> = {
	g: 'grams',
	kg: 'kilograms',
	oz: 'ounces',
	lb: 'pounds',
	ml: 'milliliters',
	l: 'liters',
	tsp: 'teaspoons',
	tbsp: 'tablespoons',
	cup: 'cups',
	floz: 'fluid ounces',
	pt: 'pints',
	qt: 'quarts',
	gal: 'gallons',
	each: 'each',
	dozen: 'dozens',
	batch: 'batches'
};

/** Made items and batches belong to recipe stages, so how they're measured never changes. */
export function canChangeMeasure(item: { kind: ItemKind; dimension: Dimension }): boolean {
	return item.kind !== 'made' && item.dimension !== 'batch';
}

const positive = (v: number | null) => v !== null && Number.isFinite(v) && v > 0;

/** Grams in one base unit of a dimension, or null when the factor is missing. */
function gramsPer(d: Dimension, f: Factors): number | null {
	const g =
		d === 'mass' ? 1 : d === 'volume' ? f.gramsPerMl : d === 'count' ? f.gramsPerEach : null;
	return g !== null && positive(g) ? g : null;
}

/**
 * What one base unit of `from` is in base units of `to` (multiply amounts by it, divide costs
 * per base by it), or null when a needed weight is missing or not greater than 0.
 */
export function measureFactor(from: Dimension, to: Dimension, f: Factors): number | null {
	if (from === to) return from === 'batch' ? null : 1;
	const a = gramsPer(from, f);
	const b = gramsPer(to, f);
	return a === null || b === null ? null : a / b;
}

type ItemRow = typeof items.$inferSelect;

async function loadItem(db: CoreDb, itemId: string): Promise<ItemRow> {
	const item = await db.select().from(items).where(eq(items.id, itemId)).get();
	if (!item) throw new ValidationError({ item: 'Item not found' });
	return item;
}

/** The weights to use: the input's where given, else the item's own. */
function resolve(item: ItemRow, input: MeasureInput): Factors {
	return {
		gramsPerMl: input.gramsPerMl !== undefined ? input.gramsPerMl : item.gramsPerMl,
		gramsPerEach: input.gramsPerEach !== undefined ? input.gramsPerEach : item.gramsPerEach
	};
}

function validate(item: ItemRow, input: MeasureInput): Factors {
	if (!canChangeMeasure(item))
		throw new ValidationError({ dimension: "This item's measure can't change" });
	if (!TARGETS.includes(input.dimension))
		throw new ValidationError({ dimension: 'Choose how this item is measured' });
	const f = resolve(item, input);
	const errors: Record<string, string> = {};
	if (f.gramsPerMl !== null && !positive(f.gramsPerMl))
		errors.gramsPerMl = 'Must be greater than 0';
	if (f.gramsPerEach !== null && !positive(f.gramsPerEach))
		errors.gramsPerEach = 'Must be greater than 0';
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return f;
}

const livePackagesNeedingSize = async (db: CoreDb, itemId: string) =>
	(
		await db
			.select({ id: packages.id })
			.from(packages)
			.where(
				and(eq(packages.itemId, itemId), eq(packages.needsSize, true), isNull(packages.archivedAt))
			)
			.all()
	).length;

/**
 * Switches how a bought item is measured, in one transaction. With a factor every item-scoped
 * amount converts: base quantities multiply by it and costs per base divide by it, on the item,
 * its packages, its stock rows and the expense, make and pack lines they came from (cents never
 * change). Rows dated before an earlier unconverted change stay in their unit. Without a factor
 * the change is recorded unconverted: stock is counted to 0 at `now`, the average starts over,
 * the minimum clears and the item and its package sizes are flagged for re-entry.
 */
export async function changeMeasure(
	db: CoreDb,
	itemId: string,
	input: MeasureInput,
	by: string | null,
	now: number
): Promise<{ converted: boolean; packagesNeedingSize: number }> {
	return await withTransaction(db, async (t) => {
		const item = await loadItem(t, itemId);
		const f = validate(item, input);
		if (input.dimension === item.dimension)
			return { converted: true, packagesNeedingSize: await livePackagesNeedingSize(t, itemId) };
		const factor = measureFactor(item.dimension, input.dimension, f);
		if (factor === null) {
			// Stock dated after the zero count would land on top of it in the old unit.
			const future = await t
				.select({ at: stockMovements.occurredAt })
				.from(stockMovements)
				.where(
					and(
						eq(stockMovements.itemId, itemId),
						isNull(stockMovements.voidedAt),
						gt(stockMovements.occurredAt, now)
					)
				)
				.orderBy(desc(stockMovements.occurredAt))
				.limit(1)
				.get();
			if (future)
				throw new ValidationError({
					dimension: `${item.name} has stock dated ${await measureDateText(t, future.at)}. Enter the weight to convert it, or switch after that date.`
				});
		}
		await t
			.insert(itemMeasureChanges)
			.values({
				id: newId('measure-change'),
				itemId,
				at: now,
				fromDimension: item.dimension,
				fromDisplayUnit: item.displayUnit,
				toDimension: input.dimension,
				factor,
				createdBy: by
			})
			.run();
		const unit = {
			dimension: input.dimension,
			displayUnit: BASE_UNIT[input.dimension],
			gramsPerMl: f.gramsPerMl,
			gramsPerEach: f.gramsPerEach
		};

		if (factor === null) {
			await writeZeroCount(t, itemId, now, by, input.dimension);
			await t
				.update(items)
				.set({ ...unit, minimumBase: null, needsCountAt: now })
				.where(eq(items.id, itemId))
				.run();
			await t.update(packages).set({ needsSize: true }).where(eq(packages.itemId, itemId)).run();
			await t
				.update(itemVariants)
				.set({ needsYield: true })
				.where(eq(itemVariants.itemId, itemId))
				.run();
			await recomputeItem(t, itemId);
			await cascadeCosts(t, [itemId], now);
			return { converted: false, packagesNeedingSize: await livePackagesNeedingSize(t, itemId) };
		}

		const since = (await latestUnconvertedChange(t, itemId))?.at ?? null;
		const inRange = and(
			eq(stockMovements.itemId, itemId),
			since === null ? undefined : gte(stockMovements.occurredAt, since)
		);
		const rows = await t
			.select({
				expenseLineId: stockMovements.expenseLineId,
				makeLineId: stockMovements.makeLineId,
				packLineId: stockMovements.packLineId
			})
			.from(stockMovements)
			.where(inRange)
			.all();
		await t
			.update(stockMovements)
			.set({
				qtyBase: sql`${stockMovements.qtyBase} * ${factor}`,
				countedBase: sql`${stockMovements.countedBase} * ${factor}`,
				lotCountedBase: sql`${stockMovements.lotCountedBase} * ${factor}`,
				unitCostCents: sql`${stockMovements.unitCostCents} / ${factor}`
			})
			.where(inRange)
			.run();
		const ids = (key: 'expenseLineId' | 'makeLineId' | 'packLineId') => [
			...new Set(rows.flatMap((r) => (r[key] ? [r[key]] : [])))
		];
		const expenseIds = ids('expenseLineId');
		if (expenseIds.length)
			await t
				.update(expenseLines)
				.set({ qtyBase: sql`${expenseLines.qtyBase} * ${factor}` })
				.where(and(inArray(expenseLines.id, expenseIds), eq(expenseLines.itemId, itemId)))
				.run();
		const makeIds = ids('makeLineId');
		if (makeIds.length)
			await t
				.update(makeSessionLines)
				.set({
					qtyBase: sql`${makeSessionLines.qtyBase} * ${factor}`,
					unitCostCents: sql`${makeSessionLines.unitCostCents} / ${factor}`
				})
				.where(and(inArray(makeSessionLines.id, makeIds), eq(makeSessionLines.itemId, itemId)))
				.run();
		const packIds = ids('packLineId');
		if (packIds.length)
			await t
				.update(packLines)
				.set({
					qtyBase: sql`${packLines.qtyBase} * ${factor}`,
					unitCostCents: sql`${packLines.unitCostCents} / ${factor}`
				})
				.where(and(inArray(packLines.id, packIds), eq(packLines.itemId, itemId)))
				.run();
		// A package still waiting for its size has nothing to convert.
		await t
			.update(packages)
			.set({ sizeBase: sql`${packages.sizeBase} * ${factor}` })
			.where(and(eq(packages.itemId, itemId), eq(packages.needsSize, false)))
			.run();
		// A yield is per parent base unit, so it shrinks as the base unit grows.
		await t
			.update(itemVariants)
			.set({ yieldBase: sql`${itemVariants.yieldBase} / ${factor}` })
			.where(and(eq(itemVariants.itemId, itemId), eq(itemVariants.needsYield, false)))
			.run();
		await t
			.update(items)
			.set({
				...unit,
				onHandBase: item.onHandBase * factor,
				minimumBase: item.minimumBase === null ? null : item.minimumBase * factor,
				avgCostCentsPerBase: item.avgCostCentsPerBase / factor
			})
			.where(eq(items.id, itemId))
			.run();
		// Every cents amount is unchanged, so nothing downstream needs re-costing.
		return { converted: true, packagesNeedingSize: await livePackagesNeedingSize(t, itemId) };
	});
}

/** The count to 0 that starts an unconverted measure, after every row the item already has. */
async function writeZeroCount(
	db: CoreDb,
	itemId: string,
	now: number,
	by: string | null,
	to: MeasureInput['dimension']
): Promise<void> {
	const latest = (
		await db
			.select({ createdAt: stockMovements.createdAt })
			.from(stockMovements)
			.where(eq(stockMovements.itemId, itemId))
			.orderBy(desc(stockMovements.createdAt))
			.limit(1)
			.get()
	)?.createdAt;
	await db
		.insert(stockMovements)
		.values({
			id: newId('measure-movement'),
			itemId,
			type: 'adjustment',
			qtyBase: 0,
			unitCostCents: null,
			countedBase: 0,
			occurredAt: now,
			createdAt: Math.max(clock(), (latest ?? -Infinity) + 1),
			createdBy: by,
			note: `Measure changed to ${DIMENSION_WORDS[to]}; recount needed`
		})
		.run();
}

/** "a, b and c". */
function listText(words: string[]): string {
	if (words.length <= 1) return words.join('');
	return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** What a switch will do, as the confirm sheet says it: the preview, or the warning. */
export async function measurePreview(
	db: CoreDb,
	itemId: string,
	input: MeasureInput
): Promise<{ converted: boolean; text: string }> {
	const item = await loadItem(db, itemId);
	const f = validate(item, input);
	const factor = measureFactor(item.dimension, input.dimension, f);
	const oldUnit = item.displayUnit as UnitId;
	const newUnit = BASE_UNIT[input.dimension];
	const onHand = `${formatQty(fromBase(item.onHandBase, oldUnit, item))} ${UNITS[oldUnit].label}`;
	if (factor === null) {
		const hasPackages = !!(await db
			.select({ id: packages.id })
			.from(packages)
			.where(and(eq(packages.itemId, itemId), isNull(packages.archivedAt)))
			.get());
		return {
			converted: false,
			text:
				`Without a weight, the ${onHand} on hand can't be converted. Stock goes to 0 ${UNITS[newUnit].label} and the average cost starts over. Recount it when you can.` +
				(hasPackages ? ' Its package sizes need re-entering.' : '')
		};
	}
	const after = `${formatQty(item.onHandBase * factor)} ${UNITS[newUnit].label}`;
	let text = `Converts ${onHand} on hand to ${after}, plus the average cost, package sizes, the minimum and past purchases.`;
	// The recipe units that still convert once the item is measured the new way.
	const works = new Set(
		unitsFor({ dimension: input.dimension, ...f, basePerBatch: item.basePerBatch })
	);
	const used = new Set(
		(
			await db
				.select({ unit: recipeLines.unit })
				.from(recipeLines)
				// A variant line's unit is the variant's own, untouched by the parent's measure.
				.where(and(eq(recipeLines.itemId, itemId), isNull(recipeLines.variantId)))
				.all()
		).map((r) => r.unit as UnitId)
	);
	const words = (Object.keys(UNITS) as UnitId[])
		.filter((u) => used.has(u) && works.has(u))
		.map((u) => UNIT_WORDS[u]);
	if (words.length) text += ` Recipes using ${listText(words)} keep working.`;
	return { converted: true, text };
}

/**
 * The unit a stock row was recorded in: the from-unit of the earliest unconverted change after
 * it, or the item's current unit when there's none (its amounts converted with every switch).
 */
export async function unitForRowAt(
	db: CoreDb,
	itemId: string,
	occurredAt: number
): Promise<{ dimension: Dimension; displayUnit: UnitId }> {
	const change = await db
		.select({
			dimension: itemMeasureChanges.fromDimension,
			displayUnit: itemMeasureChanges.fromDisplayUnit
		})
		.from(itemMeasureChanges)
		.where(
			and(
				eq(itemMeasureChanges.itemId, itemId),
				isNull(itemMeasureChanges.factor),
				gt(itemMeasureChanges.at, occurredAt)
			)
		)
		.orderBy(asc(itemMeasureChanges.at))
		.limit(1)
		.get();
	if (change) return { dimension: change.dimension, displayUnit: change.displayUnit as UnitId };
	const item = await loadItem(db, itemId);
	return { dimension: item.dimension, displayUnit: item.displayUnit as UnitId };
}
