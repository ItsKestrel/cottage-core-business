import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import {
	events,
	expenseCategories,
	expenseLines,
	expenses,
	items,
	lots,
	orderLines,
	orders,
	payees,
	products,
	saleLines,
	writeOffs
} from '../db/schema';
import { getSettings } from '../settings';
import { UNITS, fromBase, type UnitId } from '../../units';
import { csvMoney, csvText } from '../../report-math';
import { lotAmountText } from '../../lot-amount';
import { addDays, type Range } from '../../report-period';
import { orderProfit } from './orders';
import {
	orderTaxShareMap,
	paymentsIn,
	pickedUpOrdersIn,
	rangeWindow,
	refundsAfterPickup,
	salesIn,
	ymdOf
} from './rows';
import { taxSummary } from './tax';
import { flatMapSeq } from '../async';
import { mapSeq } from '../async';

export const CSV_KINDS = [
	'sales',
	'all-sales',
	'order-payments',
	'orders',
	'expenses',
	'purchases',
	'tax',
	'waste'
] as const;
export type CsvKind = (typeof CSV_KINDS)[number];

type Cell = string | number | null;

const yes = (voided: boolean) => (voided ? 'yes' : '');

/** HH:MM local time in the business time zone. */
function timeOf(at: number, timeZone: string): string {
	return new Intl.DateTimeFormat('en-GB', {
		timeZone,
		hourCycle: 'h23',
		hour: '2-digit',
		minute: '2-digit'
	}).format(new Date(at));
}

async function eventNames(db: CoreDb): Promise<Map<string, string>> {
	return new Map(
		(await db.select({ id: events.id, name: events.name }).from(events).all()).map((e) => [
			e.id,
			e.name
		])
	);
}

function chunks<T>(list: T[], size = 500): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
	return out;
}

async function salesRows(db: CoreDb, r: Range, tz: string): Promise<Cell[][]> {
	const sales = await salesIn(db, r, { includeVoided: true });
	const names = await eventNames(db);
	const byId = new Map(sales.map((s) => [s.id, s]));
	const lines = await flatMapSeq(
		chunks([...byId.keys()]),
		async (ids) =>
			await db
				.select()
				.from(saleLines)
				.where(inArray(saleLines.saleId, ids))
				.orderBy(asc(saleLines.position))
				.all()
	);
	const linesOf = new Map<string, typeof lines>();
	for (const l of lines) linesOf.set(l.saleId, [...(linesOf.get(l.saleId) ?? []), l]);
	return sales.flatMap((s) =>
		(linesOf.get(s.id) ?? []).map((l) => [
			ymdOf(s.occurredAt, tz),
			timeOf(s.occurredAt, tz),
			s.id,
			(s.eventId && names.get(s.eventId)) || '',
			s.paymentLabel,
			l.description,
			l.qty,
			csvMoney(l.listPriceCents),
			csvMoney(l.discountCents),
			// Charged before tax in every mode: an included-tax line's charged amount holds its tax.
			csvMoney(s.taxMode === 'included' ? l.chargedCents - l.taxCents : l.chargedCents),
			csvMoney(l.taxCents),
			csvMoney(l.costCents),
			yes(s.voidedAt !== null)
		])
	);
}

/** Booth sales, picked-up orders and refunds after pickup in one list, before tax, sorted by date then time. */
async function allSalesRows(db: CoreDb, r: Range, tz: string): Promise<Cell[][]> {
	const rows: Cell[][] = (await salesRows(db, r, tz)).map(
		([date, time, id, event, payment, ...rest]) => [
			date,
			time,
			'booth',
			id,
			event,
			payment,
			...rest
		]
	);
	const picked = await pickedUpOrdersIn(db, r);
	const linesOf = new Map<string, (typeof orderLines.$inferSelect)[]>();
	for (const ids of chunks(picked.map((o) => o.id)))
		for (const l of await db
			.select()
			.from(orderLines)
			.where(inArray(orderLines.orderId, ids))
			.orderBy(asc(orderLines.position))
			.all())
			linesOf.set(l.orderId, [...(linesOf.get(l.orderId) ?? []), l]);
	for (const o of picked)
		for (const l of linesOf.get(o.id) ?? [])
			rows.push([
				ymdOf(o.pickedUpAt!, tz),
				timeOf(o.pickedUpAt!, tz),
				'order',
				o.number,
				o.customerName,
				'',
				l.description,
				l.qty,
				csvMoney(l.listPriceCents),
				csvMoney(l.discountCents),
				// Charged before tax in every mode: an included-tax line's charged amount holds its tax.
				csvMoney(o.taxMode === 'included' ? l.chargedCents - l.taxCents : l.chargedCents),
				csvMoney(l.taxCents),
				csvMoney(l.costCents),
				''
			]);
	const refunds = await refundsAfterPickup(db, await paymentsIn(db, r));
	const refundOrders = new Map(
		refunds.length
			? (
					await db
						.select()
						.from(orders)
						.where(inArray(orders.id, [...new Set(refunds.map((f) => f.orderId))]))
						.all()
				).map((o) => [o.id, o])
			: []
	);
	for (const f of refunds) {
		const o = refundOrders.get(f.orderId);
		rows.push([
			f.paidOn,
			'',
			'order refund',
			o?.number ?? '',
			o?.customerName ?? '',
			'',
			'',
			'',
			'',
			'',
			csvMoney(f.cents),
			'',
			'',
			''
		]);
	}
	// A stable sort keeps each sale's and order's lines in order; a blank time sorts first in its date.
	return rows.sort(
		(a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))
	);
}

async function orderPaymentRows(db: CoreDb, r: Range): Promise<Cell[][]> {
	const payments = await paymentsIn(db, r, { includeVoided: true });
	const ids = [...new Set(payments.map((p) => p.orderId))];
	const shares = await orderTaxShareMap(db, ids);
	const byOrder = new Map(
		ids.length
			? (await db.select().from(orders).where(inArray(orders.id, ids)).all()).map((o) => [o.id, o])
			: []
	);
	return payments.map((p) => {
		const voided = p.voidedAt !== null;
		const o = byOrder.get(p.orderId);
		return [
			p.paidOn,
			o?.number ?? '',
			o?.customerName ?? '',
			p.kind,
			csvMoney(p.amountCents),
			p.paymentLabel,
			// A voided payment never counted, so it has no share of the order's tax.
			voided ? '' : csvMoney(shares.get(p.id) ?? 0),
			yes(voided)
		];
	});
}

async function orderRows(db: CoreDb, r: Range, tz: string): Promise<Cell[][]> {
	return await mapSeq(await pickedUpOrdersIn(db, r), async (o) => [
		ymdOf(o.pickedUpAt!, tz),
		o.number,
		o.customerName,
		csvMoney(o.totalCents),
		csvMoney(o.taxCents),
		csvMoney(o.costCents),
		csvMoney((await orderProfit(db, o.id))?.profitCents ?? 0)
	]);
}

async function expenseRows(db: CoreDb, r: Range): Promise<Cell[][]> {
	const names = await eventNames(db);
	return (
		await db
			.select({
				spentOn: expenses.spentOn,
				payee: payees.name,
				category: expenseCategories.name,
				description: expenseLines.description,
				item: items.name,
				product: products.name,
				lineCents: expenseLines.lineCents,
				allocatedCents: expenseLines.allocatedCents,
				eventId: expenses.eventId,
				orderNumber: orders.number,
				voidedAt: expenses.voidedAt
			})
			.from(expenseLines)
			.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
			.innerJoin(payees, eq(payees.id, expenses.payeeId))
			.innerJoin(expenseCategories, eq(expenseCategories.id, expenseLines.categoryId))
			.leftJoin(items, eq(items.id, expenseLines.itemId))
			.leftJoin(products, eq(products.id, expenseLines.productId))
			.leftJoin(orders, eq(orders.id, expenses.orderId))
			.where(and(gte(expenses.spentOn, r.from), lt(expenses.spentOn, addDays(r.to, 1))))
			.orderBy(asc(expenses.spentOn), asc(expenses.createdAt), asc(expenseLines.position))
			.all()
	).map((l) => [
		l.spentOn,
		l.payee,
		l.category,
		l.description ?? '',
		l.item ?? l.product ?? '',
		csvMoney(l.lineCents),
		csvMoney(l.allocatedCents),
		l.eventId
			? `event: ${names.get(l.eventId) ?? 'Unknown event'}`
			: l.orderNumber !== null
				? `order: #${l.orderNumber}`
				: '',
		yes(l.voidedAt !== null)
	]);
}

async function purchaseRows(db: CoreDb, r: Range): Promise<Cell[][]> {
	return (
		(
			await db
				.select({
					spentOn: expenses.spentOn,
					payee: payees.name,
					item: items,
					qtyBase: expenseLines.qtyBase,
					cents: expenseLines.allocatedCents,
					voidedAt: expenses.voidedAt
				})
				.from(expenseLines)
				.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
				.innerJoin(payees, eq(payees.id, expenses.payeeId))
				.innerJoin(items, eq(items.id, expenseLines.itemId))
				.where(
					and(
						eq(expenseLines.kind, 'stock'),
						gte(expenses.spentOn, r.from),
						lt(expenses.spentOn, addDays(r.to, 1))
					)
				)
				.orderBy(asc(expenses.spentOn), asc(expenses.createdAt), asc(expenseLines.position))
				.all()
		)
			// No voided column here: a voided purchase shows in the expenses CSV, marked voided.
			.filter((l) => l.voidedAt === null)
			.map((l) => {
				const unit = l.item.displayUnit as UnitId;
				const qty = Number(fromBase(l.qtyBase ?? 0, unit, l.item).toFixed(4));
				return [
					l.spentOn,
					l.item.name,
					qty,
					UNITS[unit].label,
					csvMoney(l.cents),
					qty > 0 ? csvMoney(l.cents / qty) : '',
					l.payee
				];
			})
	);
}

/** One row per day per source, from the same tax rules the report uses. */
async function taxRows(db: CoreDb, r: Range): Promise<Cell[][]> {
	const rows: Cell[][] = [];
	for (let day = r.from; day <= r.to; day = addDays(day, 1))
		for (const b of (await taxSummary(db, { from: day, to: day })).bySource)
			rows.push([day, b.label, csvMoney(b.taxCents), csvMoney(b.salesBeforeTaxCents)]);
	return rows;
}

async function wasteRows(db: CoreDb, r: Range, tz: string): Promise<Cell[][]> {
	const { from: lo, to: hi } = rangeWindow(r);
	const names = await eventNames(db);
	return (
		await db
			.select({
				w: writeOffs,
				productName: products.name,
				lotName: lots.itemName,
				lotUnit: lots.unitLabel
			})
			.from(writeOffs)
			.leftJoin(products, eq(products.id, writeOffs.productId))
			.leftJoin(lots, eq(lots.id, writeOffs.lotId))
			.where(and(gte(writeOffs.occurredAt, lo), lt(writeOffs.occurredAt, hi)))
			.orderBy(asc(writeOffs.occurredAt), asc(writeOffs.createdAt))
			.all()
	)
		.filter(({ w }) => {
			const d = ymdOf(w.occurredAt, tz);
			return d >= r.from && d <= r.to;
		})
		.map(({ w, productName, lotName, lotUnit }) => [
			ymdOf(w.occurredAt, tz),
			w.kind,
			productName ?? lotName ?? '',
			// A lot's amount is in base units, so write it with its unit; products are plain counts.
			w.subject === 'lot' && lotUnit !== null ? lotAmountText(w.qty, lotUnit) : w.qty,
			csvMoney(w.costCents),
			w.retailCents === null ? '' : csvMoney(w.retailCents),
			(w.eventId && names.get(w.eventId)) || '',
			w.reason,
			yes(w.voidedAt !== null)
		]);
}

const HEADERS: Record<CsvKind, string[]> = {
	sales:
		'date,time,sale_id,event,payment_type,product,qty,list_price,discount,charged,tax,cost,voided'.split(
			','
		),
	'all-sales':
		'date,time,channel,reference,event_or_customer,payment_type,product,qty,list_price,discount,charged,tax,cost,voided'.split(
			','
		),
	'order-payments': 'date,order_number,customer,kind,amount,payment_type,tax_share,voided'.split(
		','
	),
	orders: 'pickup_date,order_number,customer,total,tax,cost,profit'.split(','),
	expenses: 'date,payee,category,description,item,amount,business_amount,tagged_to,voided'.split(
		','
	),
	purchases: 'date,item,qty,unit,amount,unit_cost,payee'.split(','),
	tax: 'date,source,tax,sales_before_tax'.split(','),
	waste: 'date,kind,product_or_item,qty,cost,retail_value,event,reason,voided'.split(',')
};

/** A kind's CSV for the range: voided rows are included and marked, totals elsewhere leave them out. */
export async function csvFor(
	db: CoreDb,
	kind: CsvKind,
	r: Range
): Promise<{ filename: string; body: string }> {
	const tz = (await getSettings(db))?.timezone ?? 'UTC';
	const rows: Record<CsvKind, () => Promise<Cell[][]>> = {
		sales: () => salesRows(db, r, tz),
		'all-sales': () => allSalesRows(db, r, tz),
		'order-payments': () => orderPaymentRows(db, r),
		orders: () => orderRows(db, r, tz),
		expenses: () => expenseRows(db, r),
		purchases: () => purchaseRows(db, r),
		tax: () => taxRows(db, r),
		waste: () => wasteRows(db, r, tz)
	};
	return {
		filename: `${kind}-${r.from}-to-${r.to}.csv`,
		body: csvText(HEADERS[kind], await rows[kind]())
	};
}
