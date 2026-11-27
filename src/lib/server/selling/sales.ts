import { and, asc, desc, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import type { AppDb } from '../db';
import { events, paymentTypes, products, saleLines, sales, writeOffs } from '../db/schema';
import { ValidationError } from '../errors';
import { taxFor } from '../events/events';
import { getSettings } from '../settings';
import {
	flagIfShort,
	productAvgAt,
	recordSaleStock,
	recordWriteOffStock,
	takeStockAt,
	voidProductMovementsFor
} from '../products/stock';
import { priceSale, type Discount, type MathLine, type TaxSetup } from '../../sale-math';
import { todayYmd } from '../../dates';

export type SaleLineInput =
	| {
			kind: 'product';
			productId: string;
			qty: number;
			discount: Discount | null;
			/** The device's price and taxable flag; used instead of the product's current ones. */
			listPriceCents?: number;
			taxable?: boolean;
	  }
	| {
			kind: 'other';
			description: string;
			amountCents: number;
			taxable: boolean;
			discount: Discount | null;
	  };

export type SaleInput = {
	/** Client-generated uuid; posting the same id again returns the stored sale. */
	id: string;
	occurredAt: number;
	eventId: string | null;
	paymentTypeId: string;
	cashReceivedCents?: number | null;
	saleDiscount: Discount | null;
	lines: SaleLineInput[];
	userId: string | null;
	/** The device's tax setup; used instead of the event's or the settings'. */
	tax?: TaxSetup;
};

export type SaleRow = typeof sales.$inferSelect;
export type SaleLineRow = typeof saleLines.$inferSelect;
export type SaleDetail = SaleRow & { lines: SaleLineRow[] };

export const QTY_ERROR = 'Quantity must be a whole number of 1 or more';
export const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function checkDiscount(d: Discount | null | undefined): void {
	if (!d) return;
	const ok =
		d.kind === 'percent'
			? isInt(d.bps) && d.bps >= 0 && d.bps <= 10000
			: d.kind === 'amount' && isInt(d.cents) && d.cents >= 0;
	if (!ok) throw new ValidationError({ discount: 'Enter a valid discount' });
}

const discountCols = (d: Discount | null) =>
	d ? { kind: d.kind, value: d.kind === 'percent' ? d.bps : d.cents } : { kind: null, value: null };

export function checkEvent(db: AppDb, eventId: string | null): void {
	if (eventId === null) return;
	if (!db.select({ id: events.id }).from(events).where(eq(events.id, eventId)).get())
		throw new ValidationError({ event: 'Event not found' });
}

export function getSale(db: AppDb, id: string): SaleDetail | null {
	const row = db.select().from(sales).where(eq(sales.id, id)).get();
	if (!row) return null;
	const lines = db
		.select()
		.from(saleLines)
		.where(eq(saleLines.saleId, id))
		.orderBy(asc(saleLines.position))
		.all();
	return { ...row, lines };
}

/**
 * Records a sale in one transaction. Price, discount, tax and cost are fixed on
 * each line now. Stock comes off fresh first, then frozen; it may go below zero,
 * which flags the product for a count.
 */
export function recordSale(db: AppDb, input: SaleInput): SaleDetail {
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		// First: an offline re-sync posts the same id again and must not deduct twice.
		const existing = getSale(t, input.id);
		if (existing) return existing;

		if (!input.id?.trim()) throw new ValidationError({ sale: 'Missing sale id' });
		if (!(typeof input.occurredAt === 'number' && Number.isFinite(input.occurredAt)))
			throw new ValidationError({ occurredAt: 'Enter a valid date' });
		if (!Array.isArray(input.lines) || input.lines.length === 0)
			throw new ValidationError({ lines: 'Add something to the sale' });
		checkDiscount(input.saleDiscount);
		if (input.tax !== undefined) {
			const ok =
				['off', 'added', 'included'].includes(input.tax?.mode) &&
				isInt(input.tax.rateBps) &&
				input.tax.rateBps >= 0 &&
				input.tax.rateBps <= 10000;
			if (!ok) throw new ValidationError({ tax: 'Check the tax' });
		}
		const createdAt = Date.now();
		const occurredAt = Math.min(input.occurredAt, createdAt);

		type Prepared = MathLine & {
			kind: 'product' | 'other';
			productId: string | null;
			description: string;
		};
		const prepared: Prepared[] = input.lines.map((l) => {
			checkDiscount(l.discount);
			if (l.kind === 'product') {
				if (!(isInt(l.qty) && l.qty >= 1)) throw new ValidationError({ qty: QTY_ERROR });
				const p = t
					.select({ name: products.name, price: products.priceCents, taxable: products.taxable })
					.from(products)
					.where(eq(products.id, l.productId))
					.get();
				if (!p) throw new ValidationError({ product: 'Product not found' });
				if (l.listPriceCents !== undefined && !(isInt(l.listPriceCents) && l.listPriceCents >= 0))
					throw new ValidationError({ price: 'Enter a valid price' });
				return {
					kind: 'product',
					productId: l.productId,
					description: p.name,
					qty: l.qty,
					listPriceCents: l.listPriceCents ?? p.price,
					taxable: l.taxable ?? p.taxable,
					discount: l.discount ?? null
				};
			}
			if (!(isInt(l.amountCents) && l.amountCents > 0))
				throw new ValidationError({ amount: 'Enter an amount' });
			return {
				kind: 'other',
				productId: null,
				description: l.description?.trim() || 'Other',
				qty: 1,
				listPriceCents: l.amountCents,
				taxable: l.taxable === true,
				discount: l.discount ?? null
			};
		});

		const pay = t.select().from(paymentTypes).where(eq(paymentTypes.id, input.paymentTypeId)).get();
		if (!pay) throw new ValidationError({ paymentType: 'Choose how they paid' });
		checkEvent(t, input.eventId);

		const tax = input.tax ?? taxFor(t, input.eventId);
		const priced = priceSale(prepared, input.saleDiscount, tax);

		let cashReceived: number | null = null;
		if (pay.isCash && input.cashReceivedCents != null) {
			if (!isInt(input.cashReceivedCents) || input.cashReceivedCents < 0)
				throw new ValidationError({ cashReceived: 'Enter an amount' });
			if (input.cashReceivedCents < priced.totalCents)
				throw new ValidationError({ cashReceived: 'That is less than the total' });
			cashReceived = input.cashReceivedCents;
		}

		const costs = prepared.map((l) => {
			if (l.productId === null) return { unit: null, cost: 0, missing: false };
			const avg = productAvgAt(t, l.productId, occurredAt);
			return avg > 0
				? { unit: avg, cost: l.qty * avg, missing: false }
				: { unit: null, cost: 0, missing: true };
		});
		const sd = discountCols(input.saleDiscount);
		t.insert(sales)
			.values({
				id: input.id,
				occurredAt,
				eventId: input.eventId,
				paymentTypeId: pay.id,
				paymentLabel: pay.label,
				subtotalCents: priced.subtotalCents,
				discountCents: priced.discountCents,
				saleDiscountKind: sd.kind,
				saleDiscountValue: sd.value,
				taxMode: tax.mode,
				taxRateBps: tax.rateBps,
				taxCents: priced.taxCents,
				totalCents: priced.totalCents,
				cashReceivedCents: cashReceived,
				costCents: costs.reduce((s, c) => s + c.cost, 0),
				costIncomplete: costs.some((c) => c.missing),
				createdAt,
				createdBy: input.userId
			})
			.run();

		prepared.forEach((l, i) => {
			const lineId = crypto.randomUUID();
			const d = discountCols(l.discount);
			const pl = priced.lines[i];
			t.insert(saleLines)
				.values({
					id: lineId,
					saleId: input.id,
					position: i,
					kind: l.kind,
					productId: l.productId,
					description: l.description,
					qty: l.qty,
					listPriceCents: l.listPriceCents,
					lineDiscountKind: d.kind,
					lineDiscountValue: d.value,
					discountCents: pl.discountCents,
					chargedCents: pl.chargedCents,
					taxable: l.taxable,
					taxCents: pl.taxCents,
					unitCostCents: costs[i].unit,
					costCents: costs[i].cost
				})
				.run();
			if (l.productId === null) return;
			recordSaleStock(t, {
				productId: l.productId,
				saleLineId: lineId,
				...takeStockAt(t, l.productId, l.qty, occurredAt),
				unitCostCents: costs[i].unit,
				occurredAt: occurredAt,
				userId: input.userId
			});
			flagIfShort(t, l.productId, occurredAt);
		});

		return getSale(t, input.id)!;
	});
}

export type ProductWriteOffInput = {
	id: string;
	kind: 'tossed' | 'given_away';
	productId: string;
	qty: number;
	eventId: string | null;
	reason: string;
	occurredAt: number;
	userId: string | null;
	/** Leftovers take from fresh only; by default fresh first, then frozen. */
	freshOnly?: boolean;
};

/** A product write-off at cost (regular price kept as retail value) and its stock row. Runs inside the caller's transaction. */
export function insertProductWriteOff(db: AppDb, input: ProductWriteOffInput): void {
	const p = db
		.select({ price: products.priceCents })
		.from(products)
		.where(eq(products.id, input.productId))
		.get();
	if (!p) throw new ValidationError({ product: 'Product not found' });
	const avg = productAvgAt(db, input.productId, input.occurredAt);
	db.insert(writeOffs)
		.values({
			id: input.id,
			kind: input.kind,
			subject: 'product',
			productId: input.productId,
			qty: input.qty,
			costCents: input.qty * avg,
			retailCents: input.qty * p.price,
			eventId: input.eventId,
			reason: input.reason,
			occurredAt: input.occurredAt,
			createdAt: Date.now(),
			createdBy: input.userId
		})
		.run();
	recordWriteOffStock(db, {
		productId: input.productId,
		writeOffId: input.id,
		...(input.freshOnly
			? { freshDelta: -input.qty, frozenDelta: 0 }
			: takeStockAt(db, input.productId, input.qty, input.occurredAt)),
		unitCostCents: avg > 0 ? avg : null,
		occurredAt: input.occurredAt,
		userId: input.userId
	});
	flagIfShort(db, input.productId, input.occurredAt);
}

export type GiveawayInput = {
	/** Client-generated; write-offs are stored as `<id>:<n>`, n from 1. */
	id: string;
	occurredAt: number;
	eventId: string | null;
	lines: { productId: string; qty: number }[];
	userId: string | null;
};

/** The write-off ids `<id>:1..n` that exist for a giveaway. */
export function giveawayIds(db: AppDb, id: string): string[] {
	const has = (wid: string) =>
		!!db.select({ id: writeOffs.id }).from(writeOffs).where(eq(writeOffs.id, wid)).get();
	const ids: string[] = [];
	for (let n = 1; has(`${id}:${n}`); n++) ids.push(`${id}:${n}`);
	return ids;
}

/** Samples and giveaways: a write-off per line at cost, with the regular price as retail value. */
export function recordGiveaway(db: AppDb, input: GiveawayInput): string[] {
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const idFor = (n: number) => `${input.id}:${n}`;
		const existing = giveawayIds(t, input.id);
		if (existing.length > 0) return existing;

		if (!input.id?.trim()) throw new ValidationError({ giveaway: 'Missing giveaway id' });
		if (!(typeof input.occurredAt === 'number' && Number.isFinite(input.occurredAt)))
			throw new ValidationError({ occurredAt: 'Enter a valid date' });
		if (!Array.isArray(input.lines) || input.lines.length === 0)
			throw new ValidationError({ lines: 'Add something to the sale' });
		for (const l of input.lines)
			if (!(isInt(l.qty) && l.qty >= 1)) throw new ValidationError({ qty: QTY_ERROR });
		checkEvent(t, input.eventId);

		return input.lines.map((l, i) => {
			const id = idFor(i + 1);
			insertProductWriteOff(t, {
				id,
				kind: 'given_away',
				productId: l.productId,
				qty: l.qty,
				eventId: input.eventId,
				reason: 'Sample',
				occurredAt: input.occurredAt,
				userId: input.userId
			});
			return id;
		});
	});
}

/**
 * How long after the sale or giveaway its Undo was tapped. With the device's tap time `at`, both
 * ends are device times (the start already clamped to when the server recorded it), each kept out
 * of the future, so an Undo that syncs late still counts from the tap. An undo queued before `at`
 * existed is timed by the server clock alone.
 */
export function undoElapsed(
	at: number | undefined,
	occurredAt: number,
	createdAt: number,
	now: number
): number {
	if (at === undefined) return now - createdAt;
	return Math.min(at, now) - Math.min(occurredAt, createdAt);
}

/** Voids a sale and its stock rows. Undo calls this with `Undone`. */
export function voidSale(db: AppDb, id: string, reason: string, now: number): void {
	const why = reason?.trim();
	if (!why) throw new ValidationError({ reason: 'Enter a reason' });
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const row = t.select().from(sales).where(eq(sales.id, id)).get();
		if (!row) throw new ValidationError({ sale: 'Sale not found' });
		if (row.voidedAt !== null) throw new ValidationError({ sale: 'This sale is already voided' });
		t.update(sales).set({ voidedAt: now, voidReason: why }).where(eq(sales.id, id)).run();
		const lineIds = t
			.select({ id: saleLines.id })
			.from(saleLines)
			.where(eq(saleLines.saleId, id))
			.all()
			.map((l) => l.id);
		voidProductMovementsFor(t, 'saleLine', lineIds, why, now);
	});
}

/** Changes only the event tag; tax and prices stay as recorded. */
export function setSaleEvent(db: AppDb, id: string, eventId: string | null): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		if (!t.select({ id: sales.id }).from(sales).where(eq(sales.id, id)).get())
			throw new ValidationError({ sale: 'Sale not found' });
		checkEvent(t, eventId);
		t.update(sales).set({ eventId }).where(eq(sales.id, id)).run();
	});
}

/** Sales with `from <= occurredAt < to`, newest first. Voided sales only on request. */
export function listSales(
	db: AppDb,
	opts: { from: number; to: number; eventId?: string | null; includeVoided?: boolean }
): SaleDetail[] {
	const conds = [gte(sales.occurredAt, opts.from), lt(sales.occurredAt, opts.to)];
	if (opts.eventId === null) conds.push(isNull(sales.eventId));
	else if (opts.eventId !== undefined) conds.push(eq(sales.eventId, opts.eventId));
	if (!opts.includeVoided) conds.push(isNull(sales.voidedAt));
	const rows = db
		.select()
		.from(sales)
		.where(and(...conds))
		.orderBy(desc(sales.occurredAt), desc(sales.createdAt))
		.all();
	if (rows.length === 0) return [];
	const lines = db
		.select()
		.from(saleLines)
		.where(
			inArray(
				saleLines.saleId,
				rows.map((r) => r.id)
			)
		)
		.orderBy(asc(saleLines.position))
		.all();
	const bySale = new Map<string, SaleLineRow[]>();
	for (const l of lines) bySale.set(l.saleId, [...(bySale.get(l.saleId) ?? []), l]);
	return rows.map((r) => ({ ...r, lines: bySale.get(r.id) ?? [] }));
}

const DAY = 86_400_000;

/**
 * Live sales income for a business month (`YYYY-MM`): what was charged less tax, which is not income.
 * Voided sales are left out.
 */
export function monthSalesCents(db: AppDb, month: string): number {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const [y, m] = month.split('-').map(Number);
	// The month lies within two days of its first and last noons; filter by business date exactly.
	const from = Date.UTC(y, m - 1, 1) - 2 * DAY;
	const to = Date.UTC(y, m, 1) + 2 * DAY;
	return db
		.select({ at: sales.occurredAt, total: sales.totalCents, tax: sales.taxCents })
		.from(sales)
		.where(and(gte(sales.occurredAt, from), lt(sales.occurredAt, to), isNull(sales.voidedAt)))
		.all()
		.filter((r) => todayYmd(tz, new Date(r.at)).startsWith(`${month}-`))
		.reduce((sum, r) => sum + r.total - r.tax, 0);
}

/** Count and total of live sales on the business day that contains `now`. */
export function todaySummary(db: AppDb, now: number): { count: number; totalCents: number } {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const today = todayYmd(tz, new Date(now));
	// Any business day lies within a day and a half of `now`; filter by its date exactly.
	const rows = db
		.select({ at: sales.occurredAt, total: sales.totalCents })
		.from(sales)
		.where(
			and(
				gte(sales.occurredAt, now - 2 * DAY),
				lt(sales.occurredAt, now + 2 * DAY),
				isNull(sales.voidedAt)
			)
		)
		.all()
		.filter((r) => todayYmd(tz, new Date(r.at)) === today);
	return { count: rows.length, totalCents: rows.reduce((s, r) => s + r.total, 0) };
}
