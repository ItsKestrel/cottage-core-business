import { parseAmount } from '../../src/lib/amount';

describe('parseAmount', () => {
	it.each([
		['2', 2],
		['1.5', 1.5],
		['.5', 0.5],
		['2.', 2],
		['  3  ', 3],
		['1/2', 0.5],
		['3/4', 0.75],
		['1 1/2', 1.5],
		['1  1/2', 1.5],
		['1-1/2', 1.5],
		['0', 0],
		['½', 0.5],
		['1½', 1.5],
		['1 ½', 1.5],
		['¾', 0.75],
		['⅛', 0.125],
		['2 ⅞', 2.875]
	])('%s -> %s', (text, n) => {
		expect(parseAmount(text)).toBeCloseTo(n, 10);
	});

	it('covers every vulgar fraction', () => {
		const want: Record<string, number> = {
			'½': 1 / 2,
			'⅓': 1 / 3,
			'⅔': 2 / 3,
			'¼': 1 / 4,
			'¾': 3 / 4,
			'⅛': 1 / 8,
			'⅜': 3 / 8,
			'⅝': 5 / 8,
			'⅞': 7 / 8,
			'⅕': 1 / 5,
			'⅖': 2 / 5,
			'⅗': 3 / 5,
			'⅘': 4 / 5,
			'⅙': 1 / 6,
			'⅚': 5 / 6
		};
		for (const [g, v] of Object.entries(want)) {
			expect(parseAmount(g)).toBeCloseTo(v, 10);
			expect(parseAmount(`2${g}`)).toBeCloseTo(2 + v, 10);
		}
	});

	it.each([
		'',
		'   ',
		'abc',
		'0x10',
		'1e3',
		'1E-2',
		'1/0',
		'1 1/0',
		'1/',
		'/2',
		'-1',
		'-1/2',
		'+1',
		'1,5',
		'1.2.3',
		'.',
		'1/2/3',
		'1 2',
		'1 1/2 3',
		'½½',
		'½ 1',
		'Infinity',
		'NaN',
		'1/2x'
	])('rejects %j', (text) => {
		expect(parseAmount(text)).toBeNull();
	});
});
