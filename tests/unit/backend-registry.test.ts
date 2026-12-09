import { readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { allPageRouteIds, pageModules, routeIds } from '../../src/lib/backend/server/registry';

/** Every folder under src/routes holding a +page file, as a route id. */
function pageFolders(dir: string, root: string): string[] {
	const names = readdirSync(dir);
	const here = names.some((n) => /^\+page(\.server)?\.(svelte|ts)$/.test(n))
		? ['/' + relative(root, dir).split(sep).join('/')]
		: [];
	return here
		.map((id) => (id === '/' ? '/' : id.replace(/\/$/, '')))
		.concat(
			names
				.map((n) => join(dir, n))
				.filter((p) => statSync(p).isDirectory())
				.flatMap((p) => pageFolders(p, root))
		);
}

it('knows every page route, server-only ones included', () => {
	const routes = resolve(process.cwd(), 'src/routes');
	const expected = pageFolders(routes, routes).map((id) => (id === '/' ? '/' : id));
	expect([...allPageRouteIds].sort()).toEqual([...expected].sort());
	for (const id of ['/lock', '/logout', '/(app)/events', '/(app)/sales'])
		expect(allPageRouteIds).toContain(id);
});

it('keys backend pages by route id', () => {
	expect(routeIds).toContain('/(app)/settings/payment-types');
	expect(pageModules['/(app)/settings/payment-types'].actions).toHaveProperty('addPayment');
});
