import { heldText } from '../../../lib/held-stock';
import { heldByProduct } from '../../../lib/core/orders/set-aside';
import { getDb } from '../../../lib/server/db';
import { listProducts } from '../../../lib/core/products/products';
import { getSettings } from '../../../lib/core/settings';
import { marginOf } from '../../../lib/recipe-cost';
import { PRODUCT_COLORS } from '../../../lib/core/products/products';
import { formatMoney } from '../../../lib/money';
import { stockByProduct } from '../../../lib/core/products/stock';
import { productCost } from '../../../lib/core/products/contents';
import type { PageServerLoad } from './$types';
import { mapSeq } from '../../../lib/core/async';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const s = await getSettings(db);
		const currency = s?.currency ?? 'USD';
		const threshold = s?.marginWarningPercent ?? 30;
		const archived = url.searchParams.get('archived') === '1';
		const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
		const stock = await stockByProduct(db);
		const held = await heldByProduct(db);
		const products = await mapSeq(
			(await listProducts(db, { includeArchived: archived })).filter(
				(p) => p.archived === archived
			),
			async (p) => {
				// Cost per pack comes from the contents and packaging; with no contents, from the
				// average over what has been stocked.
				const pc = await productCost(db, p.id);
				const avg = pc ? pc.centsPerPack : (stock.get(p.id)?.avgCostCents ?? 0);
				const known = avg > 0;
				const percent = known ? marginOf(p.priceCents, avg).marginPercent : null;
				return {
					id: p.id,
					name: p.name,
					colorHex: PRODUCT_COLORS.find((c) => c.hex === p.color)?.hex ?? p.color,
					priceText: money(p.priceCents),
					costText: known ? `Cost ${money(avg)}` : 'No cost yet',
					marginText: percent === null ? 'Margin -' : `Margin ${Math.round(percent)}%`,
					lowMargin: percent !== null && percent < threshold,
					costIncomplete: pc?.incomplete ?? false,
					stockText: `${stock.get(p.id)?.fresh ?? 0} fresh · ${stock.get(p.id)?.frozen ?? 0} frozen${heldText(held.get(p.id) ?? 0)}`,
					notForSale: !p.forSale
				};
			}
		);
		return { products, archived };
	});
