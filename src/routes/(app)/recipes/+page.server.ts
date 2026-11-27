import { getDb } from '../../../lib/server/db';
import { listRecipes } from '../../../lib/server/recipes/recipes';
import { getSettings } from '../../../lib/server/settings';
import { formatMoney } from '../../../lib/money';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const db = getDb();
	const currency = getSettings(db)?.currency ?? 'USD';
	const archived = url.searchParams.get('archived') === '1';
	const recipes = listRecipes(db, { includeArchived: archived })
		.filter((r) => r.archived === archived)
		.map((r) => ({
			id: r.id,
			name: r.name,
			// Products link to recipes again in a later task.
			productName: null as string | null,
			perItemText: formatMoney(Math.round(r.cost.perItemCents), currency, 'en-US'),
			costIncomplete: r.cost.missingCost
		}));
	return { recipes, archived };
};
