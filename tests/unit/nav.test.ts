import { AREAS } from '../../src/lib/areas';
import {
	businessItems,
	kitchenItems,
	navFor,
	settingsItem,
	tabItems,
	topItems
} from '../../src/lib/nav';

const hrefs = (items: { href: string }[]) => items.map((i) => i.href);
const labels = (items: { label: string }[]) => items.map((i) => i.label);

describe('navFor', () => {
	it('a Kitchen-only user sees Home and the kitchen pages', () => {
		const nav = navFor(['kitchen']);
		expect(labels(nav.top)).toEqual(['Home']);
		expect(labels(nav.kitchen)).toEqual(['Recipes', 'Products', 'Make', 'Package']);
		expect(nav.business).toEqual([]);
		expect(nav.settings).toBeNull();
	});

	it('a user with every area gets the full lists', () => {
		expect(navFor(AREAS)).toEqual({
			top: topItems,
			kitchen: kitchenItems,
			business: businessItems,
			settings: settingsItem,
			tabs: tabItems
		});
	});

	it('the tab bar keeps Home and More, and only the tabs the areas allow', () => {
		expect(labels(navFor(['selling', 'orders']).tabs)).toEqual([
			'Home',
			'Checkout',
			'Orders',
			'More'
		]);
		expect(labels(navFor(['orders']).tabs)).toEqual(['Home', 'Orders', 'More']);
		expect(labels(navFor([]).tabs)).toEqual(['Home', 'More']);
	});

	it('Calendar follows Orders and Expenses and Reports follow Money', () => {
		expect(hrefs(navFor(['orders']).business)).toEqual(['/calendar']);
		expect(hrefs(navFor(['money']).business)).toEqual(['/expenses', '/reports']);
	});

	it('Settings follows Admin', () => {
		expect(navFor(['admin']).settings).toEqual(settingsItem);
	});
});
