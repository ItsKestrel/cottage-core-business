import { getDb } from '../../lib/server/db';
import { getSettings } from '../../lib/server/settings';
import { monthLabel } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import type { PageServerLoad } from './$types';

// Fixed locale for now so the server renders the exact strings the page shows.
const LOCALE = 'en-US';

export const load: PageServerLoad = () => {
	const s = getSettings(getDb());
	const timezone = s?.timezone ?? 'UTC';
	const currency = s?.currency ?? 'USD';
	const salesCents = 0;
	const expensesCents = 0;
	const netCents = salesCents - expensesCents;
	return {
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
