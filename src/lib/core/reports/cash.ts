import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { expenseCategories, expenseLines, expenses, items, payees, products } from '../db/schema';
import { expenseTotals } from '../expenses/expenses';
import { UNITS, formatQty, fromBase, type UnitId } from '../../units';
import type { Range } from '../../report-period';
import { orderTaxShareMap, paymentsIn, salesIn } from './rows';

export type CashFlow = {
	incomeCents: number;
	salesIncomeCents: number;
	orderIncomeCents: number;
	taxCents: number;
	expensesCents: number;
	netCents: number;
	byCategory: { categoryId: string; name: string; cents: number }[];
};

/** Cash-basis income (sales and order payments, less tax) against business expenses. */
export async function cashFlow(db: CoreDb, r: Range): Promise<CashFlow> {
	const sales = await salesIn(db, r);
	const payments = await paymentsIn(db, r);
	const shares = await orderTaxShareMap(db, [...new Set(payments.map((p) => p.orderId))]);
	let salesIncomeCents = 0;
	let salesTax = 0;
	for (const s of sales) {
		salesIncomeCents += s.totalCents - s.taxCents;
		salesTax += s.taxCents;
	}
	let orderIncomeCents = 0;
	let orderTax = 0;
	for (const p of payments) {
		const share = shares.get(p.id) ?? 0;
		orderIncomeCents += p.amountCents - share;
		orderTax += share;
	}
	const { businessCents, byCategory } = await expenseTotals(db, r);
	const incomeCents = salesIncomeCents + orderIncomeCents;
	return {
		incomeCents,
		salesIncomeCents,
		orderIncomeCents,
		taxCents: salesTax + orderTax,
		expensesCents: businessCents,
		netCents: incomeCents - businessCents,
		byCategory
	};
}

export type CategoryDetail = {
	categoryId: string;
	name: string;
	totalCents: number;
	/** Stock lines by inventory item (kind 'item') and resale lines by product (kind 'product'), cents desc. */
	items: {
		itemId: string;
		kind: 'item' | 'product';
		name: string;
		cents: number;
		qtyText: string;
		purchases: number;
	}[];
	/** Non-stock, non-resale lines by payee, cents desc. */
	payees: {
		payee: string;
		cents: number;
		lines: { expenseId: string; spentOn: string; description: string; cents: number }[];
	}[];
};

/** Where one category's spending went in the range, or null for an unknown category. */
export async function categoryDetail(db: CoreDb, r: Range, categoryId: string): Promise<CategoryDetail | null> {
	const category = await db
		.select()
		.from(expenseCategories)
		.where(eq(expenseCategories.id, categoryId))
		.get();
	if (!category) return null;
	const lines = await db
		.select({
			expenseId: expenses.id,
			spentOn: expenses.spentOn,
			payee: payees.name,
			kind: expenseLines.kind,
			description: expenseLines.description,
			itemId: expenseLines.itemId,
			productId: expenseLines.productId,
			qtyBase: expenseLines.qtyBase,
			cents: expenseLines.allocatedCents
		})
		.from(expenseLines)
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.innerJoin(payees, eq(payees.id, expenses.payeeId))
		.where(
			and(
				eq(expenseLines.categoryId, categoryId),
				gte(expenses.spentOn, r.from),
				lte(expenses.spentOn, r.to),
				isNull(expenses.voidedAt)
			)
		)
		.orderBy(asc(expenses.spentOn), asc(expenses.createdAt), asc(expenseLines.position))
		.all();

	const itemRows = new Map(
		(await db
			.select()
			.from(items)
			.all())
			.map((i) => [i.id, i])
	);
	const productNames = new Map(
		(await db
			.select()
			.from(products)
			.all())
			.map((p) => [p.id, p.name])
	);

	const grouped = new Map<
		string,
		{
			itemId: string;
			kind: 'item' | 'product';
			name: string;
			cents: number;
			qtyBase: number;
			purchases: number;
		}
	>();
	const byPayee = new Map<string, CategoryDetail['payees'][number]>();
	let totalCents = 0;
	for (const l of lines) {
		totalCents += l.cents;
		const isStock = l.kind === 'stock' && l.itemId;
		const isResale = l.kind === 'resale' && l.productId;
		if (isStock || isResale) {
			const kind = isStock ? 'item' : 'product';
			const id = (isStock ? l.itemId : l.productId)!;
			const key = `${kind}:${id}`;
			const cur = grouped.get(key) ?? {
				itemId: id,
				kind,
				name: (isStock ? itemRows.get(id)?.name : productNames.get(id)) ?? '',
				cents: 0,
				qtyBase: 0,
				purchases: 0
			};
			cur.cents += l.cents;
			cur.qtyBase += l.qtyBase ?? 0;
			cur.purchases += 1;
			grouped.set(key, cur);
		} else {
			const cur = byPayee.get(l.payee) ?? { payee: l.payee, cents: 0, lines: [] };
			cur.cents += l.cents;
			cur.lines.push({
				expenseId: l.expenseId,
				spentOn: l.spentOn,
				description: l.description ?? '',
				cents: l.cents
			});
			byPayee.set(l.payee, cur);
		}
	}

	return {
		categoryId,
		name: category.name,
		totalCents,
		items: [...grouped.values()]
			.sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, 'en'))
			.map(({ qtyBase, ...g }) => {
				const item = g.kind === 'item' ? itemRows.get(g.itemId) : undefined;
				const unit = item?.displayUnit as UnitId | undefined;
				const qtyText =
					item && unit ? `${formatQty(fromBase(qtyBase, unit, item))} ${UNITS[unit].label}` : '';
				return { ...g, qtyText };
			}),
		payees: [...byPayee.values()].sort(
			(a, b) => b.cents - a.cents || a.payee.localeCompare(b.payee, 'en')
		)
	};
}
