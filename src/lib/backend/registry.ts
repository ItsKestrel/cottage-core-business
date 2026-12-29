// Every page's and layout's backend file, by route id. For hosts that run backends: the web app's
// own pages never load this in the browser.
import type { BackendActions, BackendLoad } from './types';

export type BackendModule = { load?: BackendLoad; actions?: BackendActions };

/** `/src/routes/(app)/orders/[id]/page.backend.ts` → `/(app)/orders/[id]`; the root is `/`. */
const routeIdOf = (file: string) =>
	file.replace(/^\/src\/routes/, '').replace(/\/[^/]+$/, '') || '/';

const byRoute = (files: Record<string, BackendModule>) =>
	Object.fromEntries(Object.entries(files).map(([file, mod]) => [routeIdOf(file), mod]));

export const pageModules: Record<string, BackendModule> = byRoute(
	import.meta.glob<BackendModule>('/src/routes/**/page.backend.ts', { eager: true })
);

export const layoutModules: Record<string, BackendModule> = byRoute(
	import.meta.glob<BackendModule>('/src/routes/**/layout.backend.ts', { eager: true })
);

/** The routes with a backend page. */
export const routeIds: string[] = Object.keys(pageModules);

/**
 * Every page route in the app, backend or not (a page is a folder with any `+page` file), so a
 * path matches the page SvelteKit would open: a static `/orders/new` is never taken for
 * `/orders/[id]`. Only the file names are used; nothing is imported.
 */
export const allPageRouteIds: string[] = [
	...new Set(
		Object.keys(
			import.meta.glob([
				'/src/routes/**/+page.svelte',
				'/src/routes/**/+page.server.ts',
				'/src/routes/**/+page.ts'
			])
		)
			.map(routeIdOf)
			.concat(routeIds)
	)
];
