import { asc, isNull } from 'drizzle-orm';
import { getDb } from '../../lib/server/db';
import { recipes } from '../../lib/core/db/schema';
import type { PageServerLoad } from './$types';
import { runExclusive } from '../../lib/core/db/lock';

// The recipes you can make: every one not archived, by name. Names only, no money.
export const load: PageServerLoad = () =>
	runExclusive(async () => ({
		recipes: getDb()
			.select({ id: recipes.id, name: recipes.name })
			.from(recipes)
			.where(isNull(recipes.archivedAt))
			.orderBy(asc(recipes.name))
			.all()
			.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en'))
			.map((r) => ({ id: r.id, name: r.name }))
	}));
