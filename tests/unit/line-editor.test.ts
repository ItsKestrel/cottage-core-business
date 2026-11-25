import {
	applyScan,
	errorsByKey,
	isBlankLine,
	mergeLines,
	newStockLine,
	NEW,
	suggestionFor,
	toDraft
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

describe('applyScan', () => {
	const hits = [{ code: '0036000291452', packageId: 'p5', itemId: 'flour' }];
	it('adds a known barcode as a filled line, then counts it', () => {
		let r = applyScan([], '0036000291452', hits, 0);
		expect(r.result).toBe('added');
		expect(r.lines[0]).toMatchObject({ itemId: 'flour', packageId: 'p5', count: '1' });
		r = applyScan(r.lines, '0036000291452', hits, r.key);
		expect(r.result).toBe('more');
		expect(r.lines).toHaveLength(1);
		expect(r.lines[0]).toMatchObject({ count: '2' });
	});
	it('asks once for an unknown barcode', () => {
		let r = applyScan([], '4006381333931', hits, 0);
		expect(r.result).toBe('unknown');
		expect(r.lines[0]).toMatchObject({ itemId: '', barcodes: ['4006381333931'] });
		r = applyScan(r.lines, '4006381333931', hits, r.key);
		expect(r.result).toBe('unknown-again');
		expect(r.lines).toHaveLength(1);
		expect(r.lines[0]).toMatchObject({ count: '2' });
	});
	it('does not change the lines it was given', () => {
		const before = [{ ...newStockLine(0), itemId: 'flour', packageId: 'p5', count: '1' }];
		const r = applyScan(before, '0036000291452', hits, 1);
		expect(r.lines).not.toBe(before);
		expect(before[0].count).toBe('1');
	});
	it('keeps barcodes when merging lines', () => {
		const a = { ...newStockLine(0), itemId: 'flour', packageId: 'p5', count: '1' };
		const b = {
			...newStockLine(1),
			itemId: 'flour',
			packageId: 'p5',
			count: '1',
			barcodes: ['4006381333931']
		};
		mergeLines(a, b);
		expect(a).toMatchObject({ count: '2', barcodes: ['4006381333931'] });
	});
	it('a line with only a barcode is not blank, and the draft carries it', () => {
		const l = { ...newStockLine(0), barcodes: ['4006381333931'] };
		expect(isBlankLine(l)).toBe(false);
		expect(toDraft(l)).toMatchObject({ barcodes: ['4006381333931'] });
		expect(toDraft(newStockLine(1))).not.toHaveProperty('barcodes');
	});
});

describe('suggestionFor', () => {
	const line = (over = {}) => ({ ...newStockLine(0), barcodes: ['B'], ...over });
	it('offers a name looked up for its own barcode while it has no item', () => {
		expect(suggestionFor(line(), { 0: { code: 'B', name: 'Flour' } })).toBe('Flour');
	});
	it('does not offer a stale name when a key is reused by another barcode', () => {
		expect(suggestionFor(line(), { 0: { code: 'A', name: 'Sugar' } })).toBeNull();
	});
	it('offers nothing once an item is chosen, or without a suggestion', () => {
		expect(
			suggestionFor(line({ itemId: 'flour' }), { 0: { code: 'B', name: 'Flour' } })
		).toBeNull();
		expect(suggestionFor(line(), {})).toBeNull();
	});
});
