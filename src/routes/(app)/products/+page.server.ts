import { getDb } from '../../../lib/server/db';
import { listProducts } from '../../../lib/server/products/products';
import { getSettings } from '../../../lib/server/settings';
import { marginOf } from '../../../lib/recipe-cost';
import { PRODUCT_COLORS } from '../../../lib/server/products/products';
import { formatMoney } from '../../../lib/money';
import { stockByProduct } from '../../../lib/server/products/stock';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const s = getSettings(db);
	const currency = s?.currency ?? 'USD';
	const threshold = s?.marginWarningPercent ?? 30;
	const archived = url.searchParams.get('archived') === '1';
	const money = (cents: number) => formatMoney(Math.round(cents), currency, 'en-US');
	const stock = stockByProduct(db);
	const products = listProducts(db, { includeArchived: archived })
		.filter((p) => p.archived === archived)
		.map((p) => {
			// Cost is the average over what has been packed; none until something is.
			const avg = stock.get(p.id)?.avgCostCents ?? 0;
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
				costIncomplete: false,
				stockText: `${stock.get(p.id)?.fresh ?? 0} fresh · ${stock.get(p.id)?.frozen ?? 0} frozen`,
				notForSale: !p.forSale
			};
		});
	return { products, archived };
};
