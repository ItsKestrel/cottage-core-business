import { getDb } from '../../../lib/server/db';
import { listRecipes } from '../../../lib/core/recipes/recipes';
import { listRecipeCategories } from '../../../lib/core/recipes/categories';
import { groupRecipes } from '../../../lib/recipe-groups';
import { getSettings } from '../../../lib/core/settings';
import { formatMoney } from '../../../lib/money';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../../lib/core/db/lock';

export const load: PageServerLoad = ({ url }) =>
	runExclusive(async () => {
		const db = getDb();
		const currency = (await getSettings(db))?.currency ?? 'USD';
		const archived = url.searchParams.get('archived') === '1';
		const recipes = (await listRecipes(db, { includeArchived: archived }))
			.filter((r) => r.archived === archived)
			.map((r) => ({
				id: r.id,
				name: r.name,
				// Products link to recipes again in a later task.
				productName: null as string | null,
				perItemText: formatMoney(Math.round(r.cost.perItemCents), currency, 'en-US'),
				costIncomplete: r.cost.missingCost,
				categoryId: r.category?.id ?? null
			}));
		// The Archived tab is a flat A to Z list; the Recipes tab groups by active category.
		const groups = groupRecipes(recipes, archived ? [] : await listRecipeCategories(db));
		return { groups, count: recipes.length, archived };
	});
