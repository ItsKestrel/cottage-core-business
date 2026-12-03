import { error, redirect } from '@sveltejs/kit';
import { areaOfPath, can, isSellingOnly, landingPath } from '../../lib/areas';
import { noAccessError } from '../../lib/server/auth/no-access';
import type { PageServerLoad } from './$types';

// Where the hook has SvelteKit draw the no-access page: errors thrown in the hook itself only get
// the plain fallback page, while an error thrown here is drawn by +error.svelte.
export const load: PageServerLoad = ({ locals, url }) => {
	const path = url.searchParams.get('path') ?? '';
	const areas = locals.user?.areas ?? [];
	const area = areaOfPath(path);
	// A Selling-only user is also shut out of pages that have no area (More, Home).
	const allowed = area ? can(areas, area) : !isSellingOnly(areas);
	if (!path.startsWith('/') || allowed) redirect(303, landingPath(areas));
	const { message, ...rest } = noAccessError(path, areas);
	error(403, message, rest);
};
