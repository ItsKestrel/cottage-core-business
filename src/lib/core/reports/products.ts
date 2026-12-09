import { and, eq, inArray } from 'drizzle-orm';
import type { CoreDb } from '../db/types';
import { orderLines, products, saleLines } from '../db/schema';
import { marginPct } from '../../report-math';
import type { Range } from '../../report-period';
import { pickedUpOrdersIn, salesIn } from './rows';

export type ProductRow = {
	productId: string;
	name: string;
	sold: number;
	salesCents: number;
	cogsCents: number;
	grossProfitCents: number;
	marginPct: number | null;
	costsMissing: boolean;
};

type LineFacts = {
	productId: string | null;
	qty: number;
	chargedCents: number;
	taxCents: number;
	unitCostCents: number | null;
	costCents: number;
};

/** Per-product units, sales and gross profit from sale lines and picked-up order lines in the range. */
export async function productSales(
	db: CoreDb,
	r: Range,
	sort: 'profit' | 'units' | 'sales' = 'profit'
): Promise<ProductRow[]> {
	const tagged: { line: LineFacts; included: boolean }[] = [];

	const saleList = await salesIn(db, r);
	if (saleList.length > 0) {
		const mode = new Map(saleList.map((s) => [s.id, s.taxMode === 'included']));
		const lines = await db
			.select()
			.from(saleLines)
			.where(
				and(
					inArray(
						saleLines.saleId,
						saleList.map((s) => s.id)
					),
					eq(saleLines.kind, 'product')
				)
			)
			.all();
		for (const line of lines) tagged.push({ line, included: mode.get(line.saleId)! });
	}
	const orderList = await pickedUpOrdersIn(db, r);
	if (orderList.length > 0) {
		const mode = new Map(orderList.map((o) => [o.id, o.taxMode === 'included']));
		const lines = await db
			.select()
			.from(orderLines)
			.where(
				and(
					inArray(
						orderLines.orderId,
						orderList.map((o) => o.id)
					),
					eq(orderLines.kind, 'product')
				)
			)
			.all();
		for (const line of lines) tagged.push({ line, included: mode.get(line.orderId)! });
	}

	const byProduct = new Map<string, ProductRow>();
	for (const { line, included } of tagged) {
		if (!line.productId) continue;
		let row = byProduct.get(line.productId);
		if (!row) {
			row = {
				productId: line.productId,
				name: '',
				sold: 0,
				salesCents: 0,
				cogsCents: 0,
				grossProfitCents: 0,
				marginPct: null,
				costsMissing: false
			};
			byProduct.set(line.productId, row);
		}
		row.sold += line.qty;
		row.salesCents += included ? line.chargedCents - line.taxCents : line.chargedCents;
		row.cogsCents += line.costCents;
		if (line.unitCostCents === null) row.costsMissing = true;
	}
	if (byProduct.size === 0) return [];

	const names = new Map(
		(
			await db
				.select({ id: products.id, name: products.name })
				.from(products)
				.where(inArray(products.id, [...byProduct.keys()]))
				.all()
		).map((p) => [p.id, p.name])
	);
	const rows = [...byProduct.values()];
	for (const row of rows) {
		row.name = names.get(row.productId) ?? 'Product';
		row.grossProfitCents = row.salesCents - row.cogsCents;
		row.marginPct = marginPct(row.salesCents, row.grossProfitCents);
	}
	const key = (x: ProductRow) =>
		sort === 'units' ? x.sold : sort === 'sales' ? x.salesCents : x.grossProfitCents;
	return rows.sort((a, b) => key(b) - key(a) || a.name.localeCompare(b.name, 'en'));
}
