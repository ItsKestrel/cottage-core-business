import { getDb } from '../../../lib/server/db';
import { listProducts } from '../../../lib/server/products/products';
import { recipeForProduct } from '../../../lib/server/recipes/recipes';
import { getSettings } from '../../../lib/server/settings';
import { isLowMargin, marginOf } from '../../../lib/recipe-cost';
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
			const recipe = recipeForProduct(db, p.id);
			const cost = recipe?.cost ?? null;
			const known = cost !== null && !cost.missingCost;
			const percent = known ? marginOf(p.priceCents, cost.perItemCents).marginPercent : null;
			return {
				id: p.id,
				name: p.name,
				colorHex: PRODUCT_COLORS.find((c) => c.hex === p.color)?.hex ?? p.color,
				priceText: money(p.priceCents),
				costText: cost ? `Cost ${money(cost.perItemCents)}` : 'No recipe',
				marginText: percent === null ? 'Margin -' : `Margin ${Math.round(percent)}%`,
				lowMargin: cost ? isLowMargin(p.priceCents, cost, threshold) : false,
				costIncomplete: cost?.missingCost ?? false,
				stockText: `${stock.get(p.id)?.fresh ?? 0} fresh · ${stock.get(p.id)?.frozen ?? 0} frozen`,
				notForSale: !p.forSale
			};
		});
	return { products, archived };
};
