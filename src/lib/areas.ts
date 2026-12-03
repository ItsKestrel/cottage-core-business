/** The parts of the app a user can be given. Shared by server and client: no server imports. */
export const AREAS = ['selling', 'orders', 'kitchen', 'inventory', 'money', 'admin'] as const;
export type Area = (typeof AREAS)[number];

export const AREA_LABELS: Record<Area, string> = {
	selling: 'Selling',
	orders: 'Orders',
	kitchen: 'Kitchen',
	inventory: 'Inventory',
	money: 'Money',
	admin: 'Admin'
};

export const AREA_HINTS: Record<Area, string> = {
	selling: 'Selling mode',
	orders: 'Orders, Calendar',
	kitchen: 'Recipes, Make, Package, Products',
	inventory: 'Inventory, Count, Shopping',
	money: 'Expenses, Sales, Reports',
	admin: 'Users and Settings'
};

/** Each page's first path segment: its area and its name. */
const PAGES: Record<string, { area: Area; name: string }> = {
	sell: { area: 'selling', name: 'Selling' },
	orders: { area: 'orders', name: 'Orders' },
	calendar: { area: 'orders', name: 'Calendar' },
	events: { area: 'orders', name: 'Events' },
	recipes: { area: 'kitchen', name: 'Recipes' },
	make: { area: 'kitchen', name: 'Make' },
	sessions: { area: 'kitchen', name: 'Make sessions' },
	package: { area: 'kitchen', name: 'Package' },
	products: { area: 'kitchen', name: 'Products' },
	inventory: { area: 'inventory', name: 'Inventory' },
	expenses: { area: 'money', name: 'Expenses' },
	sales: { area: 'money', name: 'Sales' },
	reports: { area: 'money', name: 'Reports' },
	settings: { area: 'admin', name: 'Settings' }
};

const firstSegment = (path: string) => path.split('/')[1] ?? '';

const pageOf = (path: string) => {
	const seg = firstSegment(path);
	return Object.hasOwn(PAGES, seg) ? PAGES[seg] : null;
};

/** The area a path belongs to, or null for pages open to everyone (Home, More, sign-in, PIN). */
export function areaOfPath(path: string): Area | null {
	return pageOf(path)?.area ?? null;
}

/** The name of the page a path opens, for "Expenses is part of Money". */
export function pageName(path: string): string {
	return pageOf(path)?.name ?? '';
}

/**
 * First path segments open to every signed-in user who isn't Selling-only (Home is `/` itself), and
 * the paths decided before a user's areas are looked at. Access fails closed: a segment that is
 * neither here nor in an area is refused.
 */
export const OPEN_SEGMENTS: readonly string[] = [
	'more',
	'account',
	'lock',
	'unlock',
	'logout',
	'keepalive',
	'no-access',
	'health',
	'setup',
	'login',
	'manifest.webmanifest'
];

/** Home, or a path under an open segment. Expects a decoded path. */
export function isOpenPath(path: string): boolean {
	return path === '/' || OPEN_SEGMENTS.includes(firstSegment(path));
}

/** Shown when a save would leave no active user with Admin. */
export const NEEDS_ADMIN_ERROR = 'Someone else needs Admin first.';

/** Known area ids, in AREAS order, once each. Accepts an array or its JSON text. */
export function parseAreas(raw: unknown): Area[] {
	let list = raw;
	if (typeof raw === 'string') {
		try {
			list = JSON.parse(raw);
		} catch {
			return [];
		}
	}
	if (!Array.isArray(list)) return [];
	return AREAS.filter((a) => list.includes(a));
}

/** A user who can only sell: kept in Selling mode, with nowhere else to go. */
export function isSellingOnly(areas: readonly Area[]): boolean {
	return areas.length === 1 && areas[0] === 'selling';
}

export function can(areas: readonly Area[], area: Area): boolean {
	return areas.includes(area);
}

export function landingPath(areas: readonly Area[]): '/' | '/sell' {
	return isSellingOnly(areas) ? '/sell' : '/';
}

export function areasText(areas: readonly Area[]): string {
	if (AREAS.every((a) => areas.includes(a))) return 'Everything · Admin';
	return areas.map((a) => AREA_LABELS[a]).join(', ');
}
