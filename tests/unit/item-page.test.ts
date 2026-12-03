import { asItemSheet, itemTab, itemTabHref, itemTabs } from '../../src/lib/item-page';

describe('item tabs', () => {
	it('picks the tab a bought item shows', () => {
		expect(itemTab(false, 'packages')).toBe('packages');
		expect(itemTab(false, 'history')).toBe('history');
		expect(itemTab(false, 'lots')).toBe('overview');
		expect(itemTab(false, null)).toBe('overview');
	});

	it('picks the tab a made item shows', () => {
		expect(itemTab(true, null)).toBe('lots');
		expect(itemTab(true, 'packages')).toBe('lots');
		expect(itemTab(true, 'history')).toBe('history');
	});

	it('links the default tab without a query', () => {
		expect(itemTabHref('x', 'overview', false)).toBe('/inventory/x');
		expect(itemTabHref('x', 'lots', true)).toBe('/inventory/x');
		expect(itemTabHref('x', 'history', true)).toBe('/inventory/x?tab=history');
		expect(itemTabHref('x', 'packages', false)).toBe('/inventory/x?tab=packages');
	});

	it('labels the tabs', () => {
		expect(itemTabs(true).map((t) => t.label)).toEqual(['Lots', 'History']);
		expect(itemTabs(false).map((t) => t.label)).toEqual(['Overview', 'Packages', 'History']);
	});
});

describe('item sheets', () => {
	it('accepts only known sheets', () => {
		expect(asItemSheet('cost')).toBe('cost');
		expect(asItemSheet('x')).toBeNull();
		expect(asItemSheet(null)).toBeNull();
	});
});
