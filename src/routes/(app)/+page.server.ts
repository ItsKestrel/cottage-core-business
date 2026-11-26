import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { businessDate, monthLabel } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { expenseTotals } from '../../lib/server/expenses/expenses';
import { listItems } from '../../lib/server/inventory/items';
import { itemView } from '../../lib/server/inventory/present';
import { listKits } from '../../lib/server/kitchen/prep';
import { batchesText, dayText } from '../../lib/server/kitchen/present';
import { shoppingList } from '../../lib/server/inventory/shopping';
import { listProducts } from '../../lib/server/products/products';
import { stockByProduct } from '../../lib/server/products/stock';
import type { PageServerLoad } from './$types';

// Fixed locale for now so the server renders the exact strings the page shows.
const LOCALE = 'en-US';

export const load: PageServerLoad = () => {
	const db = getDb();
	const s = getSettings(db);
	const timezone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const salesCents = 0;
	const today = businessDate(new Date(), timezone);
	const month = `${today.year}-${String(today.month).padStart(2, '0')}`;
	const expensesCents = expenseTotals(db, {
		from: `${month}-01`,
		to: `${month}-${String(today.day).padStart(2, '0')}`
	}).businessCents;
	const low = shoppingList(db);
	const netCents = salesCents - expensesCents;
	const stock = stockByProduct(db);
	const readyToSell = listProducts(db)
		.map((p) => ({ p, s: stock.get(p.id) }))
		.filter(({ s }) => s && (s.fresh !== 0 || s.frozen !== 0))
		.map(({ p, s }) => ({
			id: p.id,
			text: `${p.name} - ${s!.fresh} fresh${s!.frozen !== 0 ? ` · ${s!.frozen} frozen` : ''}`
		}));
	const prepKits = listKits(db, { status: 'waiting' })
		.slice(0, 5)
		.map((k) => ({
			id: k.id,
			recipeId: k.recipeId,
			text: `${k.recipeName} - ${batchesText(k.batches)}, prepped ${dayText(k.occurredAt, timezone, 'long').split(',')[0]}`
		}));
	return {
		hasItems: listItems(db).length > 0,
		readyToSell,
		prepKits,
		runningLowCount: low.length,
		runningLow: low.slice(0, 5).map((l) => {
			const v = itemView(l.item, currency);
			return { id: v.id, name: v.name, onHandText: v.onHandText, minimumText: v.minimumText };
		}),
		monthLabel: monthLabel(new Date(), timezone, LOCALE),
		currency,
		salesCents,
		expensesCents,
		netCents,
		salesText: formatMoney(salesCents, currency, LOCALE),
		expensesText: formatMoney(expensesCents, currency, LOCALE),
		netText: formatMoney(netCents, currency, LOCALE)
	};
};
