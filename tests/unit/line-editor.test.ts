import {
	errorsByKey,
	isBlankLine,
	newStockLine,
	NEW
} from '../../src/routes/(app)/expenses/new/LineEditor.svelte';

describe('isBlankLine', () => {
	it('is true only for an untouched stock line', () => {
		expect(isBlankLine(newStockLine(0))).toBe(true);
		expect(isBlankLine({ ...newStockLine(0), count: ' 1 ' })).toBe(true);
		expect(isBlankLine({ ...newStockLine(0), itemId: 'flour' })).toBe(false);
		expect(isBlankLine({ ...newStockLine(0), itemId: NEW, newName: 'Pecans' })).toBe(false);
		expect(isBlankLine({ ...newStockLine(0), price: '4.99' })).toBe(false);
		expect(isBlankLine({ ...newStockLine(0), count: '2' })).toBe(false);
		expect(
			isBlankLine({ key: 1, kind: 'other', description: '', categoryId: '', amount: '' })
		).toBe(false);
	});
});

describe('errorsByKey', () => {
	it('puts each line error on the key of the line that was sent at that position', () => {
		const fields = {
			amount: 'Amount must be greater than 0',
			'lines.0.price': 'Price must be 0 or more',
			'lines.1.description': 'Enter a description',
			'lines.1.amount': 'Amount must be 0 or more',
			'lines.5.item': 'Choose an item'
		};
		expect(errorsByKey(fields, [3, 7])).toEqual({
			3: { price: 'Price must be 0 or more' },
			7: { description: 'Enter a description', amount: 'Amount must be 0 or more' }
		});
		expect(errorsByKey(undefined, [0])).toEqual({});
	});
});
