import {
	UnitConversionError,
	cupGramsFromDensity,
	densityFromCupGrams,
	formatQty,
	fromBase,
	parseUnit,
	toBase,
	unitsFor,
	type ItemUnits
} from '../../src/lib/units';

const flour: ItemUnits = {
	dimension: 'mass',
	gramsPerMl: densityFromCupGrams(125),
	gramsPerEach: null,
	basePerBatch: null
};
const eggs: ItemUnits = {
	dimension: 'count',
	gramsPerMl: null,
	gramsPerEach: 50,
	basePerBatch: null
};
const milk: ItemUnits = {
	dimension: 'volume',
	gramsPerMl: null,
	gramsPerEach: null,
	basePerBatch: null
};

describe('units', () => {
	it('converts to and from base units', () => {
		expect(toBase(5, 'lb', flour)).toBeCloseTo(2267.96185, 6);
		expect(formatQty(fromBase(toBase(5, 'lb', flour), 'lb', flour))).toBe('5');
		expect(toBase(2, 'cup', flour)).toBeCloseTo(250, 6);
		expect(fromBase(250, 'cup', flour)).toBeCloseTo(2, 6);
		expect(toBase(1, 'dozen', eggs)).toBe(12);
		expect(fromBase(toBase(100, 'g', eggs), 'each', eggs)).toBe(2);
	});

	it('throws when a needed factor is missing', () => {
		expect(() => toBase(1, 'cup', { ...flour, gramsPerMl: null })).toThrow(UnitConversionError);
		expect(() => toBase(1, 'g', milk)).toThrow(/1 cup weighs/);
		expect(() => toBase(1, 'each', flour)).toThrow(/one weighs/);
	});

	it('lists usable units', () => {
		expect(unitsFor(milk)).toEqual(['ml', 'l', 'tsp', 'tbsp', 'cup', 'floz', 'pt', 'qt', 'gal']);
		expect(unitsFor(flour)).toContain('cup');
		expect(unitsFor(flour)).not.toContain('each');
	});

	it('formats quantities', () => {
		expect(formatQty(0.1 + 0.2)).toBe('0.3');
		expect(formatQty(2.256)).toBe('2.26');
		expect(formatQty(-1.5)).toBe('-1.5');
		expect(formatQty(-0.001)).toBe('0');
		expect(formatQty(5)).toBe('5');
	});

	it('parses unit text', () => {
		expect(parseUnit(' Pounds ')).toBe('lb');
		expect(parseUnit('lbs.')).toBe('lb');
		expect(parseUnit('T')).toBe('tbsp');
		expect(parseUnit('t')).toBe('tsp');
		expect(parseUnit('Fl Oz')).toBe('floz');
		expect(parseUnit('fl. oz')).toBe('floz');
		expect(parseUnit('Fl.Oz')).toBe('floz');
		expect(parseUnit('bushel')).toBeNull();
	});

	it('round-trips density', () => {
		expect(cupGramsFromDensity(densityFromCupGrams(125))).toBeCloseTo(125, 9);
	});

	it('batch unit converts only with basePerBatch', () => {
		const cookies: ItemUnits = {
			dimension: 'count',
			gramsPerMl: null,
			gramsPerEach: null,
			basePerBatch: 48
		};
		expect(toBase(1.5, 'batch', cookies)).toBe(72);
		expect(unitsFor(cookies)).toContain('batch');
		expect(() => toBase(1, 'batch', flour)).toThrow(UnitConversionError);
		expect(unitsFor(flour)).not.toContain('batch');
	});

	it('a batch-dimension item accepts only batch', () => {
		const dough: ItemUnits = {
			dimension: 'batch',
			gramsPerMl: null,
			gramsPerEach: null,
			basePerBatch: 1
		};
		expect(unitsFor(dough)).toEqual(['batch']);
		expect(toBase(2, 'batch', dough)).toBe(2);
		expect(() => toBase(1, 'g', dough)).toThrow(UnitConversionError);
	});
});
