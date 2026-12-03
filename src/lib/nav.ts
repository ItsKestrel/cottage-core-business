import { areaOfPath, can, type Area } from './areas';

export type NavItem = { href: string; label: string };

export const topItems: NavItem[] = [
	{ href: '/', label: 'Home' },
	{ href: '/sell', label: 'Checkout' },
	{ href: '/orders', label: 'Orders' }
];
export const kitchenItems: NavItem[] = [
	{ href: '/recipes', label: 'Recipes' },
	{ href: '/products', label: 'Products' },
	{ href: '/make', label: 'Make' },
	{ href: '/package', label: 'Package' },
	{ href: '/inventory', label: 'Inventory' }
];
export const businessItems: NavItem[] = [
	{ href: '/expenses', label: 'Expenses' },
	{ href: '/calendar', label: 'Calendar' },
	{ href: '/reports', label: 'Reports' }
];
export const settingsItem: NavItem = { href: '/settings', label: 'Settings' };

export const tabItems: NavItem[] = [
	{ href: '/', label: 'Home' },
	{ href: '/sell', label: 'Checkout' },
	{ href: '/orders', label: 'Orders' },
	{ href: '/more', label: 'More' }
];

/** The open-orders badge text: nothing at 0, "99+" above 99. */
export function countText(n: number): string {
	if (n <= 0) return '';
	return n > 99 ? '99+' : String(n);
}

export type Nav = {
	top: NavItem[];
	kitchen: NavItem[];
	business: NavItem[];
	settings: NavItem | null;
	tabs: NavItem[];
};

/** The menu a user sees: every link whose page is in one of their areas. Home and More are for all. */
export function navFor(areas: readonly Area[]): Nav {
	const allowed = (item: NavItem) => {
		const area = areaOfPath(item.href);
		return area === null || can(areas, area);
	};
	return {
		top: topItems.filter(allowed),
		kitchen: kitchenItems.filter(allowed),
		business: businessItems.filter(allowed),
		settings: allowed(settingsItem) ? settingsItem : null,
		tabs: tabItems.filter(allowed)
	};
}
