import { describe, expect, it } from 'vitest';
import { matchOptions, resolveTyped, type MatchOption } from '../../src/lib/item-match';
import { nameKey as fromShared } from '../../src/lib/name-key';
import { nameKey as fromServer } from '../../src/lib/server/inventory/items';

const opts: MatchOption[] = [
	{ id: 'a', label: 'Flour, all-purpose' },
	{ id: 'b', label: 'Bread flour' },
	{ id: 'c', label: 'Sugar' },
	{ id: 'd', label: 'Brown sugar' },
	{ id: 'e', label: 'Cauliflower' }
];

describe('matchOptions', () => {
	it('orders prefix, word-start, then substring', () => {
		expect(matchOptions('flo', opts).map((o) => o.label)).toEqual([
			'Flour, all-purpose',
			'Bread flour',
			'Cauliflower'
		]);
	});
	it('empty query returns first limit by label', () => {
		expect(matchOptions('', opts, 2).map((o) => o.label)).toEqual(['Bread flour', 'Brown sugar']);
	});
});

describe('resolveTyped', () => {
	it('picks an existing item ignoring case and spacing', () => {
		expect(resolveTyped('  sugar ', opts)).toEqual({ kind: 'pick', id: 'c' });
	});
	it('creates a new item with a cleaned name', () => {
		expect(resolveTyped('Vanilla  bean', opts)).toEqual({ kind: 'new', name: 'Vanilla bean' });
	});
	it('blank is empty', () => {
		expect(resolveTyped('   ', opts)).toEqual({ kind: 'empty' });
	});
});

it('nameKey is shared with the server', () => {
	expect(fromServer).toBe(fromShared);
});
