import { and, asc, desc, eq, isNull, max } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { withTransaction } from '../db/transaction';
import {
	customers,
	orderBatches,
	orderLines,
	orderPayments,
	orders,
	products,
	recipes
} from '../db/schema';
import { ValidationError } from '../errors';
import { getSettings } from '../settings';
import { priceSale, type Discount, type TaxSetup } from '../../sale-math';
import { findOrCreateCustomer, type CustomerInput } from './customers';
import { refreshOrderStatus } from './status';
import { undoPickup } from './pickup';
import { clock, currentScope, newId } from '../action-scope';

export type OrderRow = typeof orders.$inferSelect;
export type OrderLineRow = typeof orderLines.$inferSelect;
export type OrderPaymentRow = typeof orderPayments.$inferSelect;
export type OrderStatus = OrderRow['status'];

export type OrderLineInput =
	| {
			kind: 'product';
			/** The stored line's id, to keep its price, name and tax when editing. */
			id?: string;
			productId: string;
			qty: number;
			/** Each; defaults to the product's current price. */
			priceCents?: number;
			discount: Discount | null;
	  }
	| {
			kind: 'custom';
			id?: string;
			description: string;
			qty: number;
			priceCents: number;
			recipeId: string | null;
			/** Each; kept only when there is no recipe. Missing means none. */
			roughCostCents?: number | null;
			taxable: boolean;
			discount: Discount | null;
	  };

export type OrderInput = {
	customer: CustomerInput;
	dueDate: string;
	dueTime?: string | null;
	fulfilment: 'pickup' | 'delivery';
	dueNote?: string;
	notes?: string;
	discount: Discount | null;
	/** Null means the Settings rate. */
	taxRateOverrideBps: number | null;
	lines: OrderLineInput[];
};

/** Whether the order is still being worked on (not picked up or cancelled). */
export const isOpen = (status: OrderStatus) => status !== 'picked_up' && status !== 'cancelled';

export type OrderMoney = { paidCents: number; balanceCents: number; overdue: boolean };
export type OrderSummary = OrderRow & OrderMoney;
export type OrderDetail = OrderRow &
	OrderMoney & { lines: OrderLineRow[]; payments: OrderPaymentRow[] };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(s: string): boolean {
	const m = DATE.exec(s);
	if (!m) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.toISOString().slice(0, 10) === s;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function discountError(d: Discount | null): boolean {
	if (!d) return false;
	return d.kind === 'percent'
		? !isInt(d.bps) || d.bps < 0 || d.bps > 10000
		: !isInt(d.cents) || d.cents < 0;
}

/** A line with its price and tax settled, ready to price and store. */
type ResolvedLine = {
	/** The stored line it is, so what names it (stock set aside, a pickup) still finds it. */
	id: string | null;
	kind: 'product' | 'custom';
	productId: string | null;
	recipeId: string | null;
	roughCostCents: number | null;
	description: string;
	qty: number;
	setAsideQty: number;
	listPriceCents: number;
	taxable: boolean;
	discount: Discount | null;
};

/** A line this order had where the action was first done, that no order here has. */
async function isFreeId(db: CoreDb, id: string): Promise<boolean> {
	if (!currentScope()?.replay) return false;
	return !(await db
		.select({ id: orderLines.id })
		.from(orderLines)
		.where(eq(orderLines.id, id))
		.get());
}

async function resolveLines(
	db: CoreDb,
	input: OrderInput,
	stored: OrderLineRow[] = []
): Promise<ResolvedLine[]> {
	const byId = new Map(stored.map((l) => [l.id, l]));
	const errors: Record<string, string> = {};
	const out: ResolvedLine[] = [];
	const used = new Set<string>();
	for (const l of input.lines) {
		const id =
			l.id && !used.has(l.id) && (byId.has(l.id) || (await isFreeId(db, l.id))) ? l.id : null;
		if (id) used.add(id);
		if (!isInt(l.qty) || l.qty < 1 || l.qty > 9999) {
			errors.lines = 'Quantity must be a whole number from 1 to 9999';
			continue;
		}
		if (discountError(l.discount)) {
			errors.lines = 'Check the discount';
			continue;
		}
		if (l.priceCents !== undefined && (!isInt(l.priceCents) || l.priceCents < 0)) {
			errors.lines = 'A price must be 0 or more';
			continue;
		}
		if (l.kind === 'product') {
			const kept = l.id ? byId.get(l.id) : undefined;
			if (kept && kept.kind === 'product' && kept.productId === l.productId) {
				// An existing line keeps what it was saved with, even if the product changed or is archived.
				out.push({
					id,
					kind: 'product',
					productId: kept.productId,
					recipeId: null,
					roughCostCents: null,
					description: kept.description,
					qty: l.qty,
					setAsideQty: Math.min(kept.setAsideQty, l.qty),
					listPriceCents: l.priceCents ?? kept.listPriceCents,
					taxable: kept.taxable,
					discount: l.discount
				});
				continue;
			}
			const p = await db.select().from(products).where(eq(products.id, l.productId)).get();
			if (!p) {
				errors.lines = 'Product not found';
				continue;
			}
			out.push({
				id,
				kind: 'product',
				productId: p.id,
				recipeId: null,
				roughCostCents: null,
				description: p.name,
				qty: l.qty,
				setAsideQty: 0,
				listPriceCents: l.priceCents ?? p.priceCents,
				taxable: p.taxable,
				discount: l.discount
			});
		} else {
			const description = l.description.trim();
			if (description === '') {
				errors.lines = 'Describe each custom item';
				continue;
			}
			const recipeId = l.recipeId || null;
			const kept = l.id ? byId.get(l.id) : undefined;
			const keeps = kept && kept.kind === 'custom' && kept.recipeId === recipeId;
			out.push({
				id,
				kind: 'custom',
				productId: null,
				recipeId,
				roughCostCents: recipeId ? null : (l.roughCostCents ?? null),
				description,
				qty: l.qty,
				setAsideQty: keeps ? Math.min(kept.setAsideQty, l.qty) : 0,
				listPriceCents: l.priceCents,
				taxable: l.taxable,
				discount: l.discount
			});
		}
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);
	return out;
}

function checkHeader(input: OrderInput): void {
	const errors: Record<string, string> = {};
	const name = input.customer.name.trim();
	if (name.length < 1 || name.length > 60)
		errors.customer = 'Enter the customer name (up to 60 letters)';
	if (!validDate(input.dueDate)) errors.dueDate = 'Enter a due date';
	if (input.dueTime && !TIME.test(input.dueTime)) errors.dueTime = 'Enter a time like 09:30';
	if (input.fulfilment !== 'pickup' && input.fulfilment !== 'delivery')
		errors.fulfilment = 'Choose pickup or delivery';
	if (discountError(input.discount)) errors.discount = 'Check the discount';
	const o = input.taxRateOverrideBps;
	if (o !== null && (!isInt(o) || o < 0 || o > 2500)) errors.taxRate = 'Tax rate must be 0 to 25%';
	if (Object.keys(errors).length) throw new ValidationError(errors);
}

const discountCols = (d: Discount | null, kind: 'discountKind' | 'lineDiscountKind') => {
	const k = d ? d.kind : null;
	const v = d ? (d.kind === 'percent' ? d.bps : d.cents) : null;
	return kind === 'discountKind'
		? { discountKind: k, discountValue: v }
		: { lineDiscountKind: k, lineDiscountValue: v };
};

function priceOrder(lines: ResolvedLine[], discount: Discount | null, tax: TaxSetup) {
	return priceSale(
		lines.map((l) => ({
			qty: l.qty,
			listPriceCents: l.listPriceCents,
			taxable: l.taxable,
			discount: l.discount
		})),
		discount,
		tax
	);
}

async function insertLines(
	tx: CoreDb,
	orderId: string,
	lines: ResolvedLine[],
	priced: ReturnType<typeof priceOrder>
) {
	for (const [i, l] of lines.entries()) {
		const p = priced.lines[i];
		await tx
			.insert(orderLines)
			.values({
				id: l.id ?? newId('order-line', String(i)),
				orderId,
				position: i,
				kind: l.kind,
				productId: l.productId,
				recipeId: l.recipeId,
				roughCostCents: l.roughCostCents,
				description: l.description,
				qty: l.qty,
				setAsideQty: l.setAsideQty,
				listPriceCents: l.listPriceCents,
				...discountCols(l.discount, 'lineDiscountKind'),
				discountCents: p.discountCents,
				chargedCents: p.chargedCents,
				taxable: l.taxable,
				taxCents: p.taxCents
			})
			.run();
	}
}

const header = (input: OrderInput) => ({
	dueDate: input.dueDate,
	dueTime: input.dueTime || null,
	fulfilment: input.fulfilment,
	dueNote: input.dueNote?.trim() || null,
	notes: input.notes?.trim() || null
});

/** Starts as `new`, or `confirmed` when asked. `number` is the next one after the highest. */
export async function createOrder(
	db: CoreDb,
	input: OrderInput & { status?: 'new' | 'confirmed' },
	userId: string | null,
	now: number
): Promise<OrderRow> {
	checkHeader(input);
	const lines = await resolveLines(db, input);
	const s = await getSettings(db);
	const mode = s?.taxMode ?? 'off';
	const rateBps = input.taxRateOverrideBps ?? s?.taxRateBps ?? 0;
	const priced = priceOrder(lines, input.discount, { mode, rateBps });
	return await withTransaction(db, async (tx) => {
		const customer = await findOrCreateCustomer(tx, input.customer, now);
		await tx.update(customers).set({ lastOrderAt: now }).where(eq(customers.id, customer.id)).run();
		const top =
			(
				await tx
					.select({ n: max(orders.number) })
					.from(orders)
					.get()
			)?.n ?? 0;
		const row = await tx
			.insert(orders)
			.values({
				id: newId('order'),
				number: top + 1,
				customerId: customer.id,
				customerName: customer.name,
				...header(input),
				status: input.status ?? 'new',
				statusAuto: false,
				...discountCols(input.discount, 'discountKind'),
				taxMode: mode,
				taxRateBps: rateBps,
				taxRateOverrideBps: input.taxRateOverrideBps,
				subtotalCents: priced.subtotalCents,
				discountCents: priced.discountCents,
				taxCents: priced.taxCents,
				totalCents: priced.totalCents,
				createdAt: now,
				createdBy: userId
			})
			.returning()
			.get();
		await insertLines(tx, row.id, lines, priced);
		return row;
	});
}

const sameDiscount = (a: Discount | null, kind: string | null, value: number | null) =>
	(a?.kind ?? null) === kind && (a ? (a.kind === 'percent' ? a.bps : a.cents) : null) === value;

/** Whether the typed lines are exactly the stored ones (nothing to reprice). */
function sameLines(stored: OrderLineRow[], input: OrderLineInput[]): boolean {
	if (stored.length !== input.length) return false;
	return input.every((l, i) => {
		const s = stored[i];
		if (s.kind !== l.kind || s.qty !== l.qty) return false;
		if (!sameDiscount(l.discount, s.lineDiscountKind, s.lineDiscountValue)) return false;
		if (l.kind === 'product')
			return s.productId === l.productId && (l.priceCents ?? s.listPriceCents) === s.listPriceCents;
		return (
			s.description === l.description.trim() &&
			s.listPriceCents === l.priceCents &&
			s.taxable === l.taxable &&
			s.recipeId === (l.recipeId || null) &&
			s.roughCostCents === (l.recipeId ? null : (l.roughCostCents ?? null))
		);
	});
}

/**
 * Edits an order. Its lines are replaced and it is repriced. The tax mode stays as it was
 * saved, and so does the rate unless the tax override changes. A picked-up order's items and
 * pricing are locked; the rest (customer, due date, notes) can still change.
 */
export async function updateOrder(
	db: CoreDb,
	id: string,
	input: OrderInput,
	now: number
): Promise<OrderRow> {
	const cur = await db.select().from(orders).where(eq(orders.id, id)).get();
	if (!cur) throw new ValidationError({ order: 'Order not found' });
	if (cur.status === 'cancelled')
		throw new ValidationError({ lines: 'Reopen the order to change it' });
	checkHeader(input);
	const locked = cur.status === 'picked_up';
	const storedLines = await db
		.select()
		.from(orderLines)
		.where(eq(orderLines.orderId, id))
		.orderBy(asc(orderLines.position))
		.all();
	if (locked) {
		const unchanged =
			sameLines(storedLines, input.lines) &&
			sameDiscount(input.discount, cur.discountKind, cur.discountValue) &&
			input.taxRateOverrideBps === cur.taxRateOverrideBps;
		if (!unchanged)
			throw new ValidationError({ lines: 'Move it back from Picked up to change its items' });
	}
	const lines = locked ? [] : await resolveLines(db, input, storedLines);
	const row = await withTransaction(db, async (tx) => {
		const customer = await findOrCreateCustomer(tx, input.customer, now);
		const base = {
			customerId: customer.id,
			customerName: customer.name,
			...header(input)
		};
		if (locked) {
			return await tx.update(orders).set(base).where(eq(orders.id, id)).returning().get();
		}
		const s = await getSettings(tx);
		const rateBps =
			input.taxRateOverrideBps ??
			(cur.taxRateOverrideBps === null ? cur.taxRateBps : (s?.taxRateBps ?? 0));
		const priced = priceOrder(lines, input.discount, { mode: cur.taxMode, rateBps });
		await tx.delete(orderLines).where(eq(orderLines.orderId, id)).run();
		await insertLines(tx, id, lines, priced);
		return await tx
			.update(orders)
			.set({
				...base,
				...discountCols(input.discount, 'discountKind'),
				taxRateBps: rateBps,
				taxRateOverrideBps: input.taxRateOverrideBps,
				subtotalCents: priced.subtotalCents,
				discountCents: priced.discountCents,
				taxCents: priced.taxCents,
				totalCents: priced.totalCents
			})
			.where(eq(orders.id, id))
			.returning()
			.get();
	});
	// New items can change what is covered.
	await refreshOrderStatus(db, id, now);
	return (await db.select().from(orders).where(eq(orders.id, id)).get()) ?? row;
}

function paidFor(payments: OrderPaymentRow[]): number {
	return payments.filter((p) => !p.voidedAt).reduce((s, p) => s + p.amountCents, 0);
}

function money(o: OrderRow, paidCents: number, today: string): OrderMoney {
	return {
		paidCents,
		balanceCents: o.totalCents - paidCents,
		overdue: isOpen(o.status) && o.dueDate < today
	};
}

/**
 * The order with its lines, payments and money. `today` is the business's current date
 * (YYYY-MM-DD, from `todayYmd(timezone)`); an open order due before it is `overdue`.
 */
export async function getOrder(db: CoreDb, id: string, today: string): Promise<OrderDetail | null> {
	const o = await db.select().from(orders).where(eq(orders.id, id)).get();
	if (!o) return null;
	const lines = await db
		.select()
		.from(orderLines)
		.where(eq(orderLines.orderId, id))
		.orderBy(asc(orderLines.position))
		.all();
	const payments = await db
		.select()
		.from(orderPayments)
		.where(eq(orderPayments.orderId, id))
		.orderBy(asc(orderPayments.occurredAt), asc(orderPayments.createdAt))
		.all();
	return { ...o, lines, payments, ...money(o, paidFor(payments), today) };
}

const byDue = (a: OrderRow, b: OrderRow) =>
	a.dueDate.localeCompare(b.dueDate) ||
	(a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') ||
	a.number - b.number;

/** Open orders by due date and time; with `status: 'all'` (the default), the rest follow, newest due first. */
export async function listOrders(
	db: CoreDb,
	opts: { status?: 'open' | 'all'; today: string }
): Promise<OrderSummary[]> {
	const rows = await db.select().from(orders).all();
	const paid = new Map<string, number>();
	for (const p of await db.select().from(orderPayments).where(isNull(orderPayments.voidedAt)).all())
		paid.set(p.orderId, (paid.get(p.orderId) ?? 0) + p.amountCents);
	const open = rows.filter((o) => isOpen(o.status)).sort(byDue);
	const rest =
		opts.status === 'open' ? [] : rows.filter((o) => !isOpen(o.status)).sort((a, b) => byDue(b, a));
	return [...open, ...rest].map((o) => ({ ...o, ...money(o, paid.get(o.id) ?? 0, opts.today) }));
}

export const orderTitle = (o: { number: number; customerName: string }) =>
	`#${o.number} ${o.customerName}`;

/** The statuses the owner can set by tapping a chip; Picked up and Cancelled have their own steps. */
export const HAND_STATUSES = ['new', 'confirmed', 'prepping', 'ready'] as const;
export type HandStatus = (typeof HAND_STATUSES)[number];

/** Why a picked-up order's pickup rows are voided when its status is set back by hand. */
export const MOVED_BACK = 'Moved back from Picked up';

/**
 * Sets an order's status by hand, so automatic moves leave it alone (`statusAuto` false). It
 * reopens a cancelled order, and moves a picked-up one back first (its items go back in stock).
 */
export async function setStatusByHand(
	db: CoreDb,
	id: string,
	status: HandStatus,
	now = clock()
): Promise<OrderRow> {
	if (!(HAND_STATUSES as readonly string[]).includes(status))
		throw new ValidationError({ status: 'Choose New, Confirmed, Prepping or Ready' });
	const cur = await db.select().from(orders).where(eq(orders.id, id)).get();
	if (!cur) throw new ValidationError({ order: 'Order not found' });
	return await withTransaction(db, async (tx) => {
		if (cur.status === 'picked_up') await undoPickup(tx, id, MOVED_BACK, now);
		return await tx
			.update(orders)
			.set({
				status,
				statusAuto: false,
				...(cur.status === 'cancelled' ? { cancelledAt: null } : {})
			})
			.where(eq(orders.id, id))
			.returning()
			.get();
	});
}

/**
 * The owner's own number of batches of a recipe for this order (e.g. 1.5), or null to go back
 * to the rounded-up default. More than 0, with at most 2 decimals.
 */
export async function setOrderBatches(
	db: CoreDb,
	orderId: string,
	recipeId: string,
	batches: number | null
): Promise<void> {
	const o = await db
		.select({ status: orders.status })
		.from(orders)
		.where(eq(orders.id, orderId))
		.get();
	if (!o) throw new ValidationError({ order: 'Order not found' });
	if (!isOpen(o.status)) throw new ValidationError({ batches: 'This order is closed' });
	const key = and(eq(orderBatches.orderId, orderId), eq(orderBatches.recipeId, recipeId));
	if (batches === null) {
		await db.delete(orderBatches).where(key).run();
		await refreshOrderStatus(db, orderId, clock());
		return;
	}
	const hundredths = batches * 100;
	if (
		!Number.isFinite(batches) ||
		batches <= 0 ||
		batches > 999 ||
		Math.abs(hundredths - Math.round(hundredths)) > 1e-6
	)
		throw new ValidationError({ batches: 'Batches must be more than 0, like 2 or 1.5' });
	if (!(await db.select({ id: recipes.id }).from(recipes).where(eq(recipes.id, recipeId)).get()))
		throw new ValidationError({ batches: 'Recipe not found' });
	await db
		.insert(orderBatches)
		.values({ orderId, recipeId, batches })
		.onConflictDoUpdate({ target: [orderBatches.orderId, orderBatches.recipeId], set: { batches } })
		.run();
	await refreshOrderStatus(db, orderId, clock());
}
