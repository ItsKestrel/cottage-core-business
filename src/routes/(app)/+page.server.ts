import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { monthLabel } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { listItems } from '../../lib/server/inventory/items';
import { itemView } from '../../lib/server/inventory/present';
import { shoppingList } from '../../lib/server/inventory/shopping';
import type { PageServerLoad } from './$types';

// Fixed locale for now so the server renders the exact strings the page shows.
const LOCALE = 'en-US';

export const load: PageServerLoad = () => {
	const db = getDb();
	const s = getSettings(db);
	const timezone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const salesCents = 0;
	const expensesCents = 0;
	const low = shoppingList(db);
	const netCents = salesCents - expensesCents;
	return {
		hasItems: listItems(db).length > 0,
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
