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
import {
	addMatches,
	barcodeInQuery,
	perUnitText,
	rowSummary
} from '../../src/routes/(app)/expenses/new/lines';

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

describe('rowSummary', () => {
	const ctx = {
		items: [{ id: 'flour', name: 'Flour' }],
		packages: [
			{ id: 'bag', itemId: 'flour', label: '25 lb bag', needsSize: false, size: 25, unit: 'lb' },
			{ id: 'old', itemId: 'flour', label: 'Old sack', needsSize: true, size: null, unit: 'lb' }
		],
		products: [{ id: 'jam', name: 'Jam' }],
		categories: [{ id: 'eq', name: 'Equipment' }],
		prices: [
			{ packageId: 'bag', payeeId: 'costco', priceEachCents: 900 },
			{ packageId: 'bag', payeeId: null, priceEachCents: 1000 }
		],
		payeeId: 'costco',
		currency: 'USD',
		lineErrors: {}
	};
	const flour = (over = {}) => ({
		...newStockLine(0),
		itemId: 'flour',
		packageId: 'bag',
		count: '2',
		price: '9.49',
		...over
	});

	it('shows a stock line as its item, count and package, and amount', () => {
		expect(rowSummary(flour(), ctx)).toMatchObject({
			title: 'Flour',
			bought: '2 × 25 lb bag',
			amountText: '$18.98',
			pill: null
		});
	});
	it('gives an other line its category pill', () => {
		const l = {
			key: 1,
			kind: 'other' as const,
			description: 'Pan',
			categoryId: 'eq',
			amount: '12'
		};
		expect(rowSummary(l, ctx)).toMatchObject({
			title: 'Pan',
			pill: 'Equipment',
			amountText: '$12.00',
			rise: false
		});
	});
	it('marks a resale line with Resell and its count', () => {
		const l = { key: 2, kind: 'resale' as const, productId: 'jam', count: '3', price: '2.00' };
		expect(rowSummary(l, ctx)).toMatchObject({
			title: 'Jam',
			bought: '3',
			pill: 'Resell',
			amountText: '$6.00'
		});
	});
	it('says Check this line when the line has errors, before anything else', () => {
		const l = flour({ itemId: NEW, newName: 'Pecans', packageId: NEW });
		expect(rowSummary(l, ctx).pill).toBe('New item');
		expect(rowSummary(l, { ...ctx, lineErrors: { 0: { price: 'Bad' } } }).pill).toBe(
			'Check this line'
		);
	});
	it('says New item for a typed name and Size needed for a package that lost its size', () => {
		const l = flour({
			itemId: NEW,
			newName: 'Pecans',
			packageId: NEW,
			newSize: '2',
			newUnit: 'lb'
		});
		expect(rowSummary(l, ctx)).toMatchObject({ title: 'Pecans', bought: '2 × 2 lb' });
		expect(rowSummary(flour({ packageId: 'old' }), ctx).pill).toBe('Size needed');
	});
	it('flags a rise over the last price at this payee, then at any payee', () => {
		expect(rowSummary(flour({ price: '9.49' }), ctx).rise).toBe(true);
		expect(rowSummary(flour({ price: '9.00' }), ctx).rise).toBe(false);
		expect(rowSummary(flour({ price: '9.49' }), { ...ctx, payeeId: 'other' }).rise).toBe(false);
		expect(rowSummary(flour({ price: '10.01' }), { ...ctx, payeeId: null }).rise).toBe(true);
	});
});

describe('perUnitText', () => {
	const ctx = {
		packages: [
			{ id: 'box', itemId: 'butter', label: '4 lb box', needsSize: false, size: 4, unit: 'lb' }
		],
		prices: [{ packageId: 'box', payeeId: null, priceEachCents: 1432 }],
		payeeId: null,
		currency: 'USD'
	};
	const butter = (price: string) => ({
		...newStockLine(0),
		itemId: 'butter',
		packageId: 'box',
		count: '4',
		price
	});
	it('gives the price per unit and the change from last time', () => {
		expect(perUnitText(butter('16.48'), ctx)).toBe('$4.12/lb, up from $3.58');
		expect(perUnitText(butter('12.00'), ctx)).toBe('$3.00/lb, down from $3.58');
		expect(perUnitText(butter('16.48'), { ...ctx, prices: [] })).toBe('$4.12/lb');
	});
	it('uses a typed new size, and says nothing without a size or price', () => {
		const l = {
			...newStockLine(0),
			itemId: NEW,
			packageId: NEW,
			newSize: '2',
			newUnit: 'lb',
			price: '15'
		};
		expect(perUnitText(l, ctx)).toBe('$7.50/lb');
		expect(perUnitText({ ...l, newSize: '' }, ctx)).toBeNull();
		expect(perUnitText(butter(''), ctx)).toBeNull();
	});
});

describe('addMatches', () => {
	const items = [
		{ id: 'a', name: 'Butter, unsalted' },
		{ id: 'b', name: 'Flour, all-purpose' },
		{ id: 'c', name: 'Peanut butter' }
	];
	const products = [{ id: 'p', name: 'Butter mints' }];
	it('matches case-insensitively, items before products', () => {
		expect(addMatches('BUTTER', items, products)).toEqual([
			{ kind: 'stock', id: 'a', name: 'Butter, unsalted' },
			{ kind: 'stock', id: 'c', name: 'Peanut butter' },
			{ kind: 'resale', id: 'p', name: 'Butter mints' }
		]);
	});
	it('returns nothing for a blank query and at most 8', () => {
		expect(addMatches('  ', items, products)).toEqual([]);
		const many = Array.from({ length: 12 }, (_, i) => ({ id: `i${i}`, name: `Sugar ${i}` }));
		expect(addMatches('sugar', many, [{ id: 'p', name: 'Sugar cubes' }])).toHaveLength(8);
	});
});

describe('barcodeInQuery', () => {
	it('reads a run of digits shaped like a product barcode as its canonical code', () => {
		expect(barcodeInQuery('036000291452')).toEqual({ code: '0036000291452' });
		expect(barcodeInQuery(' 0036000291452 ')).toEqual({ code: '0036000291452' });
		expect(barcodeInQuery('96385074')).toEqual({ code: '96385074' });
	});
	it('marks a barcode-shaped run with a bad check digit as unreadable', () => {
		expect(barcodeInQuery('036000291453')).toEqual({ code: null });
	});
	it('leaves names and other numbers to the item search', () => {
		expect(barcodeInQuery('Flour')).toBeNull();
		expect(barcodeInQuery('7up')).toBeNull();
		expect(barcodeInQuery('12')).toBeNull();
		expect(barcodeInQuery('1234567890')).toBeNull();
		expect(barcodeInQuery('')).toBeNull();
	});
});
