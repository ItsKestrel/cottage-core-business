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
	{ href: '/sales', label: 'Sales' },
	{ href: '/events', label: 'Events' },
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
