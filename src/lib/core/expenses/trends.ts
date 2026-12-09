import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { expenseLines, expenses, items, payees } from '../db/schema';
import { change } from '../../report-math';
import type { Range } from '../../report-period';
import { UNITS, fromBase, type UnitId } from '../../units';
import { expenseTotals } from './expenses';

const pad = (n: number) => String(n).padStart(2, '0');

/** The 12 months ending with endMonth (YYYY-MM), oldest first, with each month's business spend. */
export async function monthlyTotals(
	db: CoreDb,
	endMonth: string
): Promise<{ month: string; cents: number }[]> {
	const [y, m] = endMonth.split('-').map(Number);
	const months: string[] = [];
	for (let i = 11; i >= 0; i--) {
		const t = y * 12 + (m - 1) - i;
		months.push(`${String(Math.floor(t / 12)).padStart(4, '0')}-${pad((t % 12) + 1)}`);
	}
	const rows = await db
		.select({ spentOn: expenses.spentOn, cents: expenseLines.allocatedCents })
		.from(expenseLines)
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.where(
			and(
				gte(expenses.spentOn, `${months[0]}-01`),
				lte(expenses.spentOn, `${endMonth}-31`),
				isNull(expenses.voidedAt)
			)
		)
		.all();
	const sums = new Map(months.map((k) => [k, 0]));
	for (const r of rows) {
		const k = r.spentOn.slice(0, 7);
		sums.set(k, (sums.get(k) ?? 0) + r.cents);
	}
	return months.map((month) => ({ month, cents: sums.get(month) ?? 0 }));
}

export type CategoryChange = {
	categoryId: string;
	name: string;
	cents: number;
	previousCents: number;
	trend: 'up' | 'down' | 'same' | 'new';
	pct: number | null;
};

/** Each category with spend in the current range, set against the previous range. */
export async function categoryChanges(
	db: CoreDb,
	current: Range,
	previous: Range | null
): Promise<CategoryChange[]> {
	const prev = new Map(
		previous
			? (await expenseTotals(db, previous)).byCategory.map((c) => [c.categoryId, c.cents])
			: []
	);
	return (await expenseTotals(db, current)).byCategory.map((c) => {
		const previousCents = prev.get(c.categoryId) ?? 0;
		if (previousCents === 0) {
			return { ...c, previousCents, trend: 'new' as const, pct: null };
		}
		const { cents: diff, dir } = change(c.cents, previousCents);
		return { ...c, previousCents, trend: dir, pct: Math.round((100 * diff) / previousCents) };
	});
}

export type PriceRise = {
	itemId: string;
	itemName: string;
	payeeName: string;
	unit: string;
	centsPerUnit: number;
	previousCentsPerUnit: number;
	pct: number;
};

/** Items whose latest purchase in the range cost more per display unit than the one before it. */
export async function priceWatch(db: CoreDb, range: Range): Promise<PriceRise[]> {
	const rows = await db
		.select({
			item: items,
			payeeName: payees.name,
			expenseId: expenses.id,
			spentOn: expenses.spentOn,
			lineCents: expenseLines.lineCents,
			qtyBase: expenseLines.qtyBase
		})
		.from(expenseLines)
		.innerJoin(expenses, eq(expenses.id, expenseLines.expenseId))
		.innerJoin(payees, eq(payees.id, expenses.payeeId))
		.innerJoin(items, eq(items.id, expenseLines.itemId))
		.where(
			and(
				eq(expenseLines.kind, 'stock'),
				isNull(expenses.voidedAt),
				lte(expenses.spentOn, range.to)
			)
		)
		.orderBy(asc(expenses.spentOn), asc(expenses.createdAt), asc(expenseLines.position))
		.all();
	// Oldest first, so the last two entries per item are the previous and latest purchases.
	const byItem = new Map<string, typeof rows>();
	for (const r of rows) {
		if (r.qtyBase === null || r.qtyBase <= 0) continue;
		byItem.set(r.item.id, [...(byItem.get(r.item.id) ?? []), r]);
	}
	const out: PriceRise[] = [];
	for (const list of byItem.values()) {
		if (list.length < 2) continue;
		const latest = list[list.length - 1];
		if (latest.spentOn < range.from) continue;
		// The previous purchase is from an earlier expense, never another line of the same receipt.
		const before = list.findLast((r) => r.expenseId !== latest.expenseId);
		if (!before) continue;
		const unit = latest.item.displayUnit as UnitId;
		const perUnit = (r: (typeof rows)[number]) =>
			r.lineCents / r.qtyBase! / fromBase(1, unit, r.item);
		const now = perUnit(latest);
		const was = perUnit(before);
		if (now <= was) continue;
		out.push({
			itemId: latest.item.id,
			itemName: latest.item.name,
			payeeName: latest.payeeName,
			unit: UNITS[unit].label,
			centsPerUnit: now,
			previousCentsPerUnit: was,
			pct: Math.round((100 * (now - was)) / was)
		});
	}
	return out.sort((a, b) => b.pct - a.pct || a.itemName.localeCompare(b.itemName, 'en'));
}
