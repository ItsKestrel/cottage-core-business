import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	items,
	lots,
	packLines,
	packs as packsTable,
	productLines as productLinesTable,
	products,
	recipeStages,
	stockMovements
} from '../db/schema';
import { ValidationError } from '../errors';
import { avgCostAt, costKnown, recomputeItem, recordDerivedMovement } from '../inventory/ledger';
import { belowZeroWarnings } from '../inventory/present';
import { notBeforeDay } from '../kitchen/dates';
import { openLots, recomputeLot, useLot, type LotView } from '../kitchen/lots';
import { unitsOf } from '../recipes/links';
import { lotAmountText } from '../../lot-amount';
import { qtyBaseOf } from '../../recipe-cost';
import { UNITS, formatQty, type Dimension, type UnitId } from '../../units';
import { listProducts } from './products';
import { recordPackStock, voidProductMovementsForPack } from './stock';
import { filterSeq, mapSeq } from '../async';
import { clock, newId, replaying } from '../action-scope';

// Packing turns finished made-item lots (plus packaging) into product stock. packOptions and
// packPreview are for the Package screen and carry no money; getPack and listPacks are owner reads.

export type PackOptions = {
	ready: { itemId: string; itemName: string; amountText: string; lots: LotView[] }[];
	products: { productId: string; name: string; upTo: number }[];
};

export type PackPreview = {
	takes: {
		itemId: string;
		itemName: string;
		qtyBase: number;
		beforeBase: number;
		afterBase: number;
		amountText: string;
		/** The unit the item's lots count in: batch, a count label, g or ml. */
		unitLabel: string;
		/** False when the line's unit can't be converted to the item's: qtyBase is then 0 and
		 *  recordPack needs the amount typed in. */
		known: boolean;
	}[];
	packaging: { itemName: string; amountText: string; qty: number; unitLabel: string }[];
	totalItems: number;
	expectedItems: number;
};

export type PackInput = {
	productId: string;
	packs: number;
	/** Overrides the scaled amount, by content item id, in the item's own unit. */
	takes?: Record<string, number>;
	location: 'fresh' | 'frozen';
	occurredAt: number;
	userId: string | null;
};

export type PackResult = { packId: string; warnings: string[] };

export type PackLine = typeof packLines.$inferSelect;

export type PackDetail = {
	id: string;
	productId: string;
	productName: string;
	packs: number;
	location: 'fresh' | 'frozen';
	costCents: number;
	perPackCents: number | null;
	costIncomplete: boolean;
	occurredAt: number;
	createdAt: number;
	voided: boolean;
	voidReason: string | null;
	lines: PackLine[];
};

const EPSILON = 1e-9;
const MAX_PACKS = 1000;
const PACKS_ERROR = 'Packs must be a whole number of 1 or more';
const DATE_MESSAGE = "Can't be before the day it was made";
const round9 = (n: number) => Math.round(n * 1e9) / 1e9;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

type ItemRow = typeof items.$inferSelect;

/** The singular unit a made item's lots count in: batch, a count label, g or ml. */
function labelOf(item: ItemRow): string {
	const d: Dimension = item.dimension;
	if (d === 'batch') return UNITS.batch.label;
	if (d === 'count') return item.countLabel ?? UNITS.each.label;
	return d === 'mass' ? UNITS.g.label : UNITS.ml.label;
}

/** The base unit an amount of the item is stored in. */
const BASE_UNIT: Record<Dimension, UnitId> = {
	batch: 'batch',
	count: 'each',
	mass: 'g',
	volume: 'ml'
};

type Content = { item: ItemRow; perPackBase: number | null };
type Packaging = { item: ItemRow; qty: number; unit: UnitId; perPackBase: number | null };

/** A product's contents by item (lines of one item added together) and its packaging lines. */
async function productPlan(
	db: CoreDb,
	productId: string
): Promise<{ contents: Content[]; packaging: Packaging[] }> {
	const rows = await db
		.select({ line: productLinesTable, item: items })
		.from(productLinesTable)
		.innerJoin(items, eq(items.id, productLinesTable.itemId))
		.where(eq(productLinesTable.productId, productId))
		.orderBy(productLinesTable.position)
		.all();
	const contents = new Map<string, Content>();
	const packaging: Packaging[] = [];
	for (const { line, item } of rows) {
		const base = qtyBaseOf(line.qty, line.unit as UnitId, unitsOf(item));
		if (line.kind === 'packaging') {
			packaging.push({ item, qty: line.qty, unit: line.unit as UnitId, perPackBase: base });
			continue;
		}
		const c = contents.get(item.id);
		if (!c) contents.set(item.id, { item, perPackBase: base });
		else c.perPackBase = c.perPackBase === null || base === null ? null : c.perPackBase + base;
	}
	return { contents: [...contents.values()], packaging };
}

/** A product's packaging lines: each item and how much one pack uses (null when it can't convert). */
export async function productPackaging(
	db: CoreDb,
	productId: string
): Promise<{ itemId: string; perPackBase: number | null }[]> {
	return (await productPlan(db, productId)).packaging.map((p) => ({
		itemId: p.item.id,
		perPackBase: p.perPackBase
	}));
}

/** What's on hand of each item: the sum of its open lots, oldest lot first. */
async function onHandByItem(
	db: CoreDb,
	itemIds: string[]
): Promise<Map<string, { base: number; lots: LotView[] }>> {
	const out = new Map<string, { base: number; lots: LotView[] }>();
	for (const id of itemIds) out.set(id, { base: 0, lots: [] });
	for (const lot of await openLots(db, { itemIds })) {
		const e = out.get(lot.itemId)!;
		e.base = round9(e.base + lot.remainingBase);
		e.lots.push(lot);
	}
	return out;
}

/** Output items of each recipe's last (Finished) stage. */
export async function finishedItemIds(db: CoreDb): Promise<string[]> {
	const stages = await db
		.select({
			recipeId: recipeStages.recipeId,
			position: recipeStages.position,
			itemId: recipeStages.outputItemId
		})
		.from(recipeStages)
		.all();
	const last = new Map<string, { position: number; itemId: string | null }>();
	for (const s of stages) {
		const cur = last.get(s.recipeId);
		if (!cur || s.position > cur.position) last.set(s.recipeId, s);
	}
	return [...last.values()].flatMap((s) => (s.itemId ? [s.itemId] : []));
}

/** Ready to package (finished items and any made item in some product's contents) and what to pack into. */
export async function packOptions(db: CoreDb): Promise<PackOptions> {
	const contentIds = (
		await db
			.select({ itemId: productLinesTable.itemId })
			.from(productLinesTable)
			.where(eq(productLinesTable.kind, 'content'))
			.all()
	).map((r) => r.itemId);
	const readyIds = [...new Set([...(await finishedItemIds(db)), ...contentIds])];
	const stock = await onHandByItem(db, readyIds);
	const ready: PackOptions['ready'] = [];
	for (const id of readyIds) {
		const s = stock.get(id)!;
		if (!s.lots.length) continue;
		ready.push({
			itemId: id,
			itemName: s.lots[0].itemName,
			amountText: lotAmountText(s.base, s.lots[0].unitLabel),
			lots: s.lots
		});
	}
	ready.sort((a, b) => a.itemName.localeCompare(b.itemName, 'en'));

	const listed: PackOptions['products'] = [];
	for (const p of await listProducts(db)) {
		const { contents } = await productPlan(db, p.id);
		if (!contents.length) continue;
		const have = await onHandByItem(
			db,
			contents.map((c) => c.item.id)
		);
		const upTo = Math.min(
			...contents.map((c) =>
				c.perPackBase && c.perPackBase > 0
					? Math.floor(have.get(c.item.id)!.base / c.perPackBase + EPSILON)
					: 0
			)
		);
		listed.push({ productId: p.id, name: p.name, upTo });
	}
	const canPack = listed.filter((p) => p.upTo > 0);
	return { ready, products: [...canPack, ...listed.filter((p) => p.upTo === 0)] };
}

function requirePacks(packs: number): void {
	if (!(isNum(packs) && Number.isInteger(packs) && packs >= 1 && packs <= MAX_PACKS))
		throw new ValidationError({ packs: PACKS_ERROR });
}

/** The contents scaled to `packs`, with before and after amounts. No money. */
export async function packPreview(
	db: CoreDb,
	productId: string,
	packs: number
): Promise<PackPreview> {
	requirePacks(packs);
	const { contents, packaging } = await productPlan(db, productId);
	const have = await onHandByItem(
		db,
		contents.map((c) => c.item.id)
	);
	const takes = contents.map((c) => {
		const qtyBase = round9((c.perPackBase ?? 0) * packs);
		const beforeBase = have.get(c.item.id)!.base;
		return {
			itemId: c.item.id,
			itemName: c.item.name,
			qtyBase,
			beforeBase,
			afterBase: round9(beforeBase - qtyBase),
			amountText: lotAmountText(qtyBase, labelOf(c.item)),
			unitLabel: labelOf(c.item),
			known: c.perPackBase !== null
		};
	});
	const total = round9(takes.reduce((s, t) => s + t.qtyBase, 0));
	return {
		takes,
		packaging: packaging.map((p) => {
			const unitLabel = UNITS[p.unit]?.label ?? p.unit;
			return {
				itemName: p.item.name,
				amountText: `${formatQty(p.qty * packs)} ${unitLabel}`,
				qty: round9(p.qty * packs),
				unitLabel
			};
		}),
		totalItems: total,
		expectedItems: total
	};
}

/**
 * Packs a product in one transaction: takes each content item from its open lots oldest first,
 * deducts the packaging at its average cost, and adds the packs to product stock at
 * (lot costs + packaging) / packs. A total that differs from the expected one saves with a warning.
 */
export async function recordPack(db: CoreDb, input: PackInput): Promise<PackResult> {
	requirePacks(input.packs);
	if (input.location !== 'fresh' && input.location !== 'frozen')
		throw new ValidationError({ location: 'Choose fresh or frozen' });
	if (!isNum(input.occurredAt)) throw new ValidationError({ occurredAt: 'Enter a valid date' });
	const product = await db.select().from(products).where(eq(products.id, input.productId)).get();
	if (!product) throw new ValidationError({ product: 'Product not found' });
	const { contents, packaging } = await productPlan(db, input.productId);
	if (!contents.length)
		throw new ValidationError({ product: 'This product has no contents to pack' });

	const errors: Record<string, string> = {};
	const plan = contents.map((c) => {
		const expected = c.perPackBase === null ? null : round9(c.perPackBase * input.packs);
		const override = input.takes?.[c.item.id];
		if (override !== undefined && !(isNum(override) && override >= 0))
			errors[`takes.${c.item.id}`] = 'Enter an amount of 0 or more';
		else if (override === undefined && expected === null)
			errors[`takes.${c.item.id}`] = `Enter how much ${c.item.name} to take`;
		return { ...c, expected, take: round9(override ?? expected ?? 0) };
	});
	if (Object.keys(errors).length) throw new ValidationError(errors);

	const have = await onHandByItem(
		db,
		contents.map((c) => c.item.id)
	);
	// Packs already made are recorded even when that's more than is here: from what was made by
	// then, and the rest from the newest of it, whatever became of it.
	const replay = replaying();
	const madeByThen = async (at: number) => {
		try {
			return !!(await notBeforeDay(db, at, input.occurredAt, DATE_MESSAGE));
		} catch (e) {
			if (e instanceof ValidationError) return false;
			throw e;
		}
	};
	const newest = async (itemId: string): Promise<{ id: string; occurredAt: number } | null> => {
		if (!replay) return null;
		const rows = await db
			.select({ id: lots.id, occurredAt: lots.occurredAt })
			.from(lots)
			.where(and(eq(lots.itemId, itemId), isNull(lots.voidedAt)))
			.orderBy(desc(lots.occurredAt), desc(lots.createdAt), desc(lots.id))
			.all();
		for (const r of rows) if (await madeByThen(r.occurredAt)) return r;
		return null;
	};
	if (replay)
		for (const h of have.values()) {
			h.lots = await filterSeq(h.lots, (l) => madeByThen(l.occurredAt));
			h.base = round9(h.lots.reduce((s, l) => s + l.remainingBase, 0));
		}
	for (const p of plan) {
		const onHand = have.get(p.item.id)!.base;
		if (p.take > onHand + EPSILON && !(await newest(p.item.id)))
			throw new ValidationError({
				[`takes.${p.item.id}`]: `Only ${lotAmountText(onHand, labelOf(p.item))} ${p.item.name} on hand`
			});
	}

	const warnings: string[] = [];
	const total = round9(plan.reduce((s, p) => s + p.take, 0));
	const expected = round9(plan.reduce((s, p) => s + (p.expected ?? p.take), 0));
	if (Math.abs(total - expected) > EPSILON)
		warnings.push(
			`${formatQty(total)} items for ${input.packs} packs - expected ${formatQty(expected)}`
		);

	// Packed the same day as a lot it uses, the pack (its packaging and its stock too) is kept
	// just after the latest such lot; a day before one was made is refused.
	let occurredAt = input.occurredAt;
	const uses = new Map<string, { id: string; qty: number }[]>();
	for (const p of plan) {
		const from: { id: string; qty: number }[] = [];
		uses.set(p.item.id, from);
		let left = p.take;
		for (const lot of have.get(p.item.id)!.lots) {
			if (left <= EPSILON) break;
			const qty = round9(Math.min(left, lot.remainingBase));
			if (qty <= EPSILON) continue;
			occurredAt = await notBeforeDay(db, lot.occurredAt, occurredAt, DATE_MESSAGE);
			from.push({ id: lot.id, qty });
			left = round9(left - qty);
		}
		const rest = left > EPSILON ? await newest(p.item.id) : null;
		if (rest) {
			const same = from.find((u) => u.id === rest.id);
			if (same) same.qty = round9(same.qty + left);
			else from.push({ id: rest.id, qty: left });
			occurredAt = await notBeforeDay(db, rest.occurredAt, occurredAt, DATE_MESSAGE);
		}
	}

	const packId = newId('pack');
	await withTransaction(db, async (t) => {
		await t
			.insert(packsTable)
			.values({
				id: packId,
				productId: product.id,
				productName: product.name,
				packs: input.packs,
				location: input.location,
				costCents: 0,
				perPackCents: null,
				costIncomplete: false,
				occurredAt: occurredAt,
				createdAt: clock(),
				createdBy: input.userId
			})
			.run();
		let cost = 0;
		let incomplete = false;
		let position = 0;
		const touched = new Set<string>();

		for (const p of plan) {
			for (const { id: lotId, qty } of uses.get(p.item.id)!) {
				const unitCost = await lotUnitCost(t, lotId);
				const lineCost = unitCost === null ? null : qty * unitCost;
				if (lineCost === null) incomplete = true;
				else cost += lineCost;
				const lineId = newId('pack-line-content');
				await t
					.insert(packLines)
					.values({
						id: lineId,
						packId,
						position: position++,
						kind: 'content',
						itemId: p.item.id,
						itemName: p.item.name,
						lotId,
						qty,
						unit: BASE_UNIT[p.item.dimension],
						qtyBase: qty,
						unitCostCents: unitCost,
						costCents: lineCost
					})
					.run();
				await useLot(t, {
					lotId,
					qtyBase: qty,
					occurredAt: occurredAt,
					userId: input.userId,
					packLineId: lineId
				});
			}
			touched.add(p.item.id);
		}

		for (const pk of packaging) {
			const qtyBase = pk.perPackBase === null ? null : round9(pk.perPackBase * input.packs);
			const unitCost = await avgCostAt(t, pk.item.id, occurredAt);
			const lineCost = qtyBase === null ? null : qtyBase * unitCost;
			// An unconvertible line isn't deducted (warn, don't block); it marks the cost incomplete.
			if (lineCost === null || !(await costKnown(t, pk.item.id, unitCost))) incomplete = true;
			if (lineCost !== null) cost += lineCost;
			const lineId = newId('pack-line-packaging');
			await t
				.insert(packLines)
				.values({
					id: lineId,
					packId,
					position: position++,
					kind: 'packaging',
					itemId: pk.item.id,
					itemName: pk.item.name,
					lotId: null,
					qty: pk.qty * input.packs,
					unit: pk.unit,
					qtyBase,
					unitCostCents: unitCost,
					costCents: lineCost
				})
				.run();
			if (qtyBase !== null && qtyBase > EPSILON)
				await recordDerivedMovement(t, {
					itemId: pk.item.id,
					type: 'pack',
					qtyBase: -qtyBase,
					unitCostCents: unitCost,
					occurredAt: occurredAt,
					createdBy: input.userId,
					packLineId: lineId
				});
			else if (qtyBase === null) warnings.push(`Couldn't work out how much ${pk.item.name} to use`);
			touched.add(pk.item.id);
		}

		const perPack = cost / input.packs;
		await t
			.update(packsTable)
			.set({ costCents: cost, perPackCents: perPack, costIncomplete: incomplete })
			.where(eq(packsTable.id, packId))
			.run();
		await recordPackStock(t, {
			productId: product.id,
			packId,
			fresh: input.location === 'fresh' ? input.packs : 0,
			frozen: input.location === 'frozen' ? input.packs : 0,
			unitCostCents: perPack,
			occurredAt: occurredAt,
			userId: input.userId
		});
		for (const id of touched) await recomputeItem(t, id);
		warnings.push(...(await belowZeroWarnings(t, touched)));
	});
	return { packId, warnings };
}

/** LotView carries no money; the lot's fixed unit cost comes straight from its row. */
async function lotUnitCost(db: CoreDb, lotId: string): Promise<number | null> {
	return (
		(await db.select({ c: lots.unitCostCents }).from(lots).where(eq(lots.id, lotId)).get())?.c ??
		null
	);
}

/**
 * Voids a pack: restores the lots and packaging it used and takes its packs out of product
 * stock. Refused when the product no longer has that many packs (some have left stock).
 */
export async function voidPack(db: CoreDb, id: string, reason: string, now: number): Promise<void> {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Give a reason for voiding' });
	await withTransaction(db, async (t) => {
		const pack = await t.select().from(packsTable).where(eq(packsTable.id, id)).get();
		if (!pack) throw new ValidationError({ pack: 'Pack not found' });
		if (pack.voidedAt !== null) throw new ValidationError({ pack: 'This pack is already voided' });
		const product = await t.select().from(products).where(eq(products.id, pack.productId)).get();
		if (!product || product.freshQty + product.frozenQty - pack.packs < 0)
			throw new ValidationError({ pack: 'Some of these packs have already left stock' });

		const lineIds = (
			await t.select({ id: packLines.id }).from(packLines).where(eq(packLines.packId, id)).all()
		).map((l) => l.id);
		const live = lineIds.length
			? and(inArray(stockMovements.packLineId, lineIds), isNull(stockMovements.voidedAt))
			: undefined;
		const rows = live
			? await t
					.select({ itemId: stockMovements.itemId, lotId: stockMovements.lotId })
					.from(stockMovements)
					.where(live)
					.all()
			: [];
		if (live)
			await t.update(stockMovements).set({ voidedAt: now, voidReason: why }).where(live).run();
		await t
			.update(packsTable)
			.set({ voidedAt: now, voidReason: why })
			.where(eq(packsTable.id, id))
			.run();
		for (const lotId of new Set(rows.flatMap((r) => (r.lotId ? [r.lotId] : []))))
			await recomputeLot(t, lotId);
		for (const itemId of new Set(rows.map((r) => r.itemId))) await recomputeItem(t, itemId);
		await voidProductMovementsForPack(t, id, why, now);
	});
}

async function detailOf(db: CoreDb, p: typeof packsTable.$inferSelect): Promise<PackDetail> {
	return {
		id: p.id,
		productId: p.productId,
		productName: p.productName,
		packs: p.packs,
		location: p.location,
		costCents: p.costCents,
		perPackCents: p.perPackCents,
		costIncomplete: p.costIncomplete,
		occurredAt: p.occurredAt,
		createdAt: p.createdAt,
		voided: p.voidedAt !== null,
		voidReason: p.voidReason,
		lines: await db
			.select()
			.from(packLines)
			.where(eq(packLines.packId, p.id))
			.orderBy(packLines.position)
			.all()
	};
}

export async function getPack(db: CoreDb, id: string): Promise<PackDetail | null> {
	const p = await db.select().from(packsTable).where(eq(packsTable.id, id)).get();
	return p ? await detailOf(db, p) : null;
}

/** Packs newest first, voided ones included. */
export async function listPacks(db: CoreDb, opts: { limit?: number } = {}): Promise<PackDetail[]> {
	return await mapSeq(
		await db
			.select()
			.from(packsTable)
			.orderBy(desc(packsTable.occurredAt), desc(packsTable.createdAt))
			.limit(opts.limit ?? 50)
			.all(),
		async (p) => await detailOf(db, p)
	);
}
