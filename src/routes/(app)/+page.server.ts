import { getDb, type AppDb } from '../../lib/server/db';
import { isNotNull } from 'drizzle-orm';
import { products, recipes } from '../../lib/server/db/schema';
import { producingStage } from '../../lib/server/recipes/links';
import { getSettings } from '../../lib/server/settings';
import { businessDate, monthLabel } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { expenseTotals } from '../../lib/server/expenses/expenses';
import { monthSalesCents } from '../../lib/server/selling/sales';
import { listItems } from '../../lib/server/inventory/items';
import { itemView } from '../../lib/server/inventory/present';
import { lowStock } from '../../lib/server/inventory/shopping';
import { openLots, type LotLocation } from '../../lib/server/kitchen/lots';
import { finishedItemIds, packOptions } from '../../lib/server/products/packing';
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
const LIST_MAX = 5;

/**
 * Open lots of made items not at a recipe's Finished stage, one row per producing recipe: the recipe with the
 * oldest lot first, and its lots oldest first.
 */
function inProgressRows(db: AppDb, finishedIds: Set<string>) {
	const names = new Map(
		db
			.select({ id: recipes.id, name: recipes.name })
			.from(recipes)
			.all()
			.map((r) => [r.id, r.name])
	);
	const rows = new Map<string, { recipeId: string | null; name: string; parts: string[] }>();
	for (const l of openLots(db)) {
		if (finishedIds.has(l.itemId)) continue;
		const recipeId = producingStage(db, l.itemId)?.recipeId ?? l.recipeId;
		const key = recipeId ?? `item:${l.itemId}`;
		const name = (recipeId && names.get(recipeId)) || l.itemName;
		let row = rows.get(key);
		if (!row) rows.set(key, (row = { recipeId, name, parts: [] }));
		// "Sugar cookie dough - Bulk dough" reads as "Bulk dough" inside its recipe's row.
		const item = l.itemName.startsWith(`${name} - `)
			? l.itemName.slice(name.length + 3)
			: l.itemName;
		row.parts.push(`${l.amountText} ${item} (${PLACE[l.location]})`);
	}
	return [...rows].map(([key, r]) => ({
		id: r.recipeId ?? key,
		text: `${r.name} - ${r.parts.join(', ')}`,
		href: r.recipeId ? `/make/${r.recipeId}` : '/make'
	}));
}

export const load: PageServerLoad = () => {
	const db = getDb();
	const s = getSettings(db);
	const timezone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const today = businessDate(new Date(), timezone);
	const month = `${today.year}-${String(today.month).padStart(2, '0')}`;
	const salesCents = monthSalesCents(db, month);
	const expensesCents = expenseTotals(db, {
		from: `${month}-01`,
		to: `${month}-${String(today.day).padStart(2, '0')}`
	}).businessCents;
	const low = lowStock(db);
	// Finished items (and anything a product packs) are ready to package. Everything not
	// finished is in progress, even a dough a product packs: usable either way.
	const ready = packOptions(db).ready;
	const progress = inProgressRows(db, new Set(finishedItemIds(db)));
	// Make lines first, so the cap never hides something only you can make.
	const lowShown = [
		...low.filter((l) => l.action === 'make'),
		...low.filter((l) => l.action === 'buy')
	].slice(0, LIST_MAX);
	const netCents = salesCents - expensesCents;
	const stock = stockByProduct(db);
	const flagged = new Set(
		db
			.select({ id: products.id })
			.from(products)
			.where(isNotNull(products.needsCountAt))
			.all()
			.map((r) => r.id)
	);
	const readyToSell = listProducts(db)
		.map((p) => ({ p, s: stock.get(p.id) }))
		.filter(({ s }) => s && (s.fresh !== 0 || s.frozen !== 0))
		.map(({ p, s }) => ({
			id: p.id,
			needsCount: flagged.has(p.id),
			text: `${p.name} - ${s!.fresh} fresh${s!.frozen !== 0 ? ` · ${s!.frozen} frozen` : ''}`
		}));
	return {
		hasItems: listItems(db).length > 0,
		readyToSell,
		inProgress: progress.slice(0, LIST_MAX),
		inProgressMore: Math.max(0, progress.length - LIST_MAX),
		readyToPackage: ready.map((r) => ({
			itemId: r.itemId,
			text: `${r.itemName} - ${r.amountText}`
		})),
		runningLowCount: low.length,
		runningLowMore: low.length - lowShown.length,
		runningLow: lowShown.map((l) => {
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
