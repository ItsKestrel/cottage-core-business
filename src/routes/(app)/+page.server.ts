import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { businessDate, monthLabel } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { expenseTotals } from '../../lib/server/expenses/expenses';
import { listItems } from '../../lib/server/inventory/items';
import { itemView } from '../../lib/server/inventory/present';
import { lowStock } from '../../lib/server/inventory/shopping';
import { weekdayText } from '../../lib/server/kitchen/dates';
import { openLots, type LotLocation } from '../../lib/server/kitchen/lots';
import { packOptions } from '../../lib/server/products/packing';
import { listProducts } from '../../lib/server/products/products';
import { stockByProduct } from '../../lib/server/products/stock';
import type { PageServerLoad } from './$types';

// Fixed locale for now so the server renders the exact strings the page shows.
const LOCALE = 'en-US';
const PLACE: Record<LotLocation, string> = {
	pantry: 'Pantry',
	fridge: 'Fridge',
	freezer: 'Freezer'
};
const IN_PROGRESS_MAX = 5;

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
	const low = lowStock(db);
	// Finished items (and anything a product packs) are ready to package; the rest is in progress.
	const ready = packOptions(db).ready;
	const readyIds = new Set(ready.map((r) => r.itemId));
	const inProgress = openLots(db)
		.filter((l) => !readyIds.has(l.itemId))
		.slice(0, IN_PROGRESS_MAX)
		.map((l) => ({
			id: l.id,
			text: `${l.itemName} - ${l.amountText}, ${PLACE[l.location]}, made ${weekdayText(l.occurredAt, timezone)}`,
			href: l.recipeId ? `/make/${l.recipeId}` : '/make'
		}));
	const netCents = salesCents - expensesCents;
	const stock = stockByProduct(db);
	const readyToSell = listProducts(db)
		.map((p) => ({ p, s: stock.get(p.id) }))
		.filter(({ s }) => s && (s.fresh !== 0 || s.frozen !== 0))
		.map(({ p, s }) => ({
			id: p.id,
			text: `${p.name} - ${s!.fresh} fresh${s!.frozen !== 0 ? ` · ${s!.frozen} frozen` : ''}`
		}));
	return {
		hasItems: listItems(db).length > 0,
		readyToSell,
		inProgress,
		readyToPackage: ready.map((r) => ({
			itemId: r.itemId,
			text: `${r.itemName} - ${r.amountText}`
		})),
		runningLowCount: low.length,
		runningLow: low.slice(0, 5).map((l) => {
			const v = itemView(l.item, currency);
			return {
				id: v.id,
				name: v.name,
				onHandText: v.onHandText,
				minimumText: v.minimumText,
				action: l.action,
				href:
					l.action === 'make'
						? l.recipeId
							? `/make/${l.recipeId}`
							: '/make'
						: '/inventory/shopping'
			};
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
