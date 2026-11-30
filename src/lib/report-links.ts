export const REPORTS: { label: string; path: string }[] = [
	{ label: 'Overview', path: '/reports' },
	{ label: 'Events', path: '/reports/events' },
	{ label: 'Orders', path: '/reports/orders' },
	{ label: 'Products', path: '/reports/products' },
	{ label: 'Giveaways & waste', path: '/reports/waste' },
	{ label: 'Inventory value', path: '/reports/inventory' },
	{ label: 'Tax', path: '/reports/tax' },
	{ label: 'Export CSV', path: '/reports/export' }
];

/** The REPORTS path a pathname belongs to; expenses count as Overview and export/<kind> as Export CSV. */
export function currentReport(pathname: string): string {
	const clean = pathname.replace(/\/+$/, '') || '/';
	for (const r of REPORTS) {
		if (r.path === '/reports') continue;
		if (clean === r.path || clean.startsWith(r.path + '/')) return r.path;
	}
	return '/reports';
}

const PERIOD_KEYS = ['p', 'd', 'from', 'to'];

/** A report's link that keeps only the period, so a filter on one report doesn't leak into the next. */
export function reportHref(path: string, search: Pick<URLSearchParams, 'get'>): string {
	const kept = new URLSearchParams();
	for (const k of PERIOD_KEYS) {
		const v = search.get(k);
		if (v !== null) kept.set(k, v);
	}
	const q = kept.toString();
	return q ? `${path}?${q}` : path;
}
