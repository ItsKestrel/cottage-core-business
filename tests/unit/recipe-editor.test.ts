import {
	containerOptions,
	errorsByKey,
	unitTypeahead
} from '../../src/routes/(app)/recipes/RecipeEditor.svelte';

describe('recipe editor errorsByKey', () => {
	it('puts an error after a skipped blank line on its own line', () => {
		// The server drops the blank line 1 but keys errors by the index that was sent.
		const out = errorsByKey(
			{ 'lines.2.amount': 'Amount must be greater than 0', name: 'Enter a name' },
			'lines',
			['a', 'blank', 'c']
		);
		expect(out).toEqual({ c: { amount: 'Amount must be greater than 0' } });
	});

	it('maps container errors by prefix and ignores unknown indexes', () => {
		const out = errorsByKey(
			{ 'containers.1.name': 'Name each container', 'containers.5.name': 'x', 'lines.0.item': 'y' },
			'containers',
			['k1', 'k2']
		);
		expect(out).toEqual({ k2: { name: 'Name each container' } });
	});
});

describe('recipe editor containerOptions', () => {
	it('numbers each container, then during baking, then a new one', () => {
		expect(
			containerOptions([
				{ key: 'a', name: 'Dry mix' },
				{ key: 'b', name: '  ' }
			])
		).toEqual([
			{ value: 'a', label: '1: Dry mix', number: 1 },
			{ value: 'b', label: '2', number: 2 },
			{ value: '', label: 'During baking', kind: 'oven' },
			{ value: '__new', label: 'New container...', kind: 'new' }
		]);
	});

	it('offers during baking and a new one when there are no containers', () => {
		expect(containerOptions([]).map((o) => o.label)).toEqual(['During baking', 'New container...']);
	});
});

describe('recipe editor unitTypeahead', () => {
	const units = [
		'g',
		'kg',
		'oz',
		'lb',
		'ml',
		'L',
		'tsp',
		'tbsp',
		'cup',
		'fl oz',
		'gal',
		'each'
	].map((label) => ({ id: label === 'fl oz' ? 'floz' : label.toLowerCase(), label }));

	it('prefers a unit whose label is exactly what was typed', () => {
		expect(unitTypeahead('g', units)).toBe('g');
		expect(unitTypeahead('L', units)).toBe('l');
		expect(unitTypeahead('lb', units)).toBe('lb');
	});

	it('otherwise picks the first unit that starts with it, ignoring case', () => {
		expect(unitTypeahead('ga', units)).toBe('gal');
		expect(unitTypeahead('TB', units)).toBe('tbsp');
		expect(unitTypeahead('fl', units)).toBe('floz');
		expect(unitTypeahead('c', units)).toBe('cup');
	});

	it('returns null when nothing matches', () => {
		expect(unitTypeahead('x', units)).toBeNull();
		expect(unitTypeahead('', units)).toBeNull();
	});
});
