import {
	actionErrors,
	actionValues,
	asItemSheet,
	itemTab,
	itemTabHref,
	itemTabs
} from '../../src/lib/item-page';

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

describe('action errors and values', () => {
	const form = {
		action: 'opening',
		fields: { amount: 'Enter an amount' },
		values: { amount: 'x' }
	};
	it('gives the failed action its fields and values', () => {
		expect(actionErrors(form, 'opening')).toEqual({ amount: 'Enter an amount' });
		expect(actionValues(form, 'opening')).toEqual({ amount: 'x' });
	});
	it('gives any other action nothing', () => {
		expect(actionErrors(form, 'setCost')).toEqual({});
		expect(actionValues(form, 'setCost')).toEqual({});
	});
	it('gives nothing without a form, or without fields or values', () => {
		expect(actionErrors(null, 'opening')).toEqual({});
		expect(actionValues(undefined, 'opening')).toEqual({});
		expect(actionErrors({ action: 'opening' }, 'opening')).toEqual({});
		expect(actionValues({ action: 'opening' }, 'opening')).toEqual({});
	});
});
