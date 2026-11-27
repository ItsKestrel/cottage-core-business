export type Dimension = 'mass' | 'volume' | 'count' | 'batch';

export type UnitId =
	| 'g'
	| 'kg'
	| 'oz'
	| 'lb'
	| 'ml'
	| 'l'
	| 'tsp'
	| 'tbsp'
	| 'cup'
	| 'floz'
	| 'pt'
	| 'qt'
	| 'gal'
	| 'each'
	| 'dozen'
	| 'batch';

export const UNITS: Record<UnitId, { dimension: Dimension; toBase: number; label: string }> = {
	g: { dimension: 'mass', toBase: 1, label: 'g' },
	kg: { dimension: 'mass', toBase: 1000, label: 'kg' },
	oz: { dimension: 'mass', toBase: 28.349523125, label: 'oz' },
	lb: { dimension: 'mass', toBase: 453.59237, label: 'lb' },
	ml: { dimension: 'volume', toBase: 1, label: 'ml' },
	l: { dimension: 'volume', toBase: 1000, label: 'L' },
	tsp: { dimension: 'volume', toBase: 4.92892159375, label: 'tsp' },
	tbsp: { dimension: 'volume', toBase: 14.78676478125, label: 'tbsp' },
	cup: { dimension: 'volume', toBase: 236.5882365, label: 'cup' },
	floz: { dimension: 'volume', toBase: 29.5735295625, label: 'fl oz' },
	pt: { dimension: 'volume', toBase: 473.176473, label: 'pt' },
	qt: { dimension: 'volume', toBase: 946.352946, label: 'qt' },
	gal: { dimension: 'volume', toBase: 3785.411784, label: 'gal' },
	each: { dimension: 'count', toBase: 1, label: 'each' },
	dozen: { dimension: 'count', toBase: 12, label: 'dozen' },
	batch: { dimension: 'batch', toBase: 1, label: 'batch' }
};

export type ItemUnits = {
	dimension: Dimension;
	gramsPerMl: number | null;
	gramsPerEach: number | null;
	/** Made items: the base units in one batch. A batch-dimension item has 1. */
	basePerBatch: number | null;
};

export class UnitConversionError extends Error {
	unit: UnitId;
	constructor(message: string, unit: UnitId) {
		super(message);
		this.name = 'UnitConversionError';
		this.unit = unit;
	}
}

const UNIT_IDS = Object.keys(UNITS) as UnitId[];

/** Grams per one base unit of a dimension, or null when the item lacks that factor. */
function gramsPerBase(dimension: Dimension, item: ItemUnits): number | null {
	if (dimension === 'mass') return 1;
	return dimension === 'volume' ? item.gramsPerMl : item.gramsPerEach;
}

const hasBatch = (item: ItemUnits) => item.basePerBatch !== null && item.basePerBatch > 0;

function canConvert(unit: UnitId, item: ItemUnits): boolean {
	if (unit === 'batch') return item.dimension === 'batch' || hasBatch(item);
	if (item.dimension === 'batch') return false;
	const d = UNITS[unit].dimension;
	return (
		d === item.dimension ||
		(gramsPerBase(d, item) !== null && gramsPerBase(item.dimension, item) !== null)
	);
}

export function unitsFor(item: ItemUnits): UnitId[] {
	return UNIT_IDS.filter((u) => canConvert(u, item));
}

function convertFactor(unit: UnitId, item: ItemUnits): number {
	if (unit === 'batch') {
		if (item.dimension === 'batch') return 1;
		if (!hasBatch(item))
			throw new UnitConversionError('Add how much one batch makes to use batch units', unit);
		return item.basePerBatch!;
	}
	if (item.dimension === 'batch')
		throw new UnitConversionError('This item is counted in batches', unit);
	const unitDim = UNITS[unit].dimension;
	if (unitDim === item.dimension) return 1;
	const from = gramsPerBase(unitDim, item);
	const to = gramsPerBase(item.dimension, item);
	if (from === null || to === null) {
		const missing = from === null ? unitDim : item.dimension;
		const what = unitDim === 'mass' ? 'weight' : unitDim;
		const need = missing === 'volume' ? 'how much 1 cup weighs' : 'how much one weighs';
		throw new UnitConversionError(`Add ${need} to use ${what} units for this item`, unit);
	}
	return from / to;
}

export function toBase(qty: number, unit: UnitId, item: ItemUnits): number {
	return qty * UNITS[unit].toBase * convertFactor(unit, item);
}

export function fromBase(baseQty: number, unit: UnitId, item: ItemUnits): number {
	return baseQty / (UNITS[unit].toBase * convertFactor(unit, item));
}

export function densityFromCupGrams(gramsPerCup: number): number {
	return gramsPerCup / UNITS.cup.toBase;
}

export function cupGramsFromDensity(gramsPerMl: number): number {
	return gramsPerMl * UNITS.cup.toBase;
}

const ALIASES: Record<UnitId, string[]> = {
	g: ['g', 'gram', 'grams'],
	kg: ['kg', 'kilogram', 'kilograms'],
	oz: ['oz', 'ounce', 'ounces'],
	lb: ['lb', 'lbs', 'pound', 'pounds'],
	ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
	l: ['l', 'liter', 'liters', 'litre', 'litres'],
	tsp: ['t', 'tsp', 'teaspoon', 'teaspoons'],
	tbsp: ['tbsp', 'tablespoon', 'tablespoons'],
	cup: ['c', 'cup', 'cups'],
	floz: ['fl oz', 'floz', 'fluid ounce', 'fluid ounces'],
	pt: ['pt', 'pint', 'pints'],
	qt: ['qt', 'quart', 'quarts'],
	gal: ['gal', 'gallon', 'gallons'],
	each: ['each', 'ea', 'count', 'ct', 'unit', 'units', 'pc', 'pcs'],
	dozen: ['dozen', 'doz'],
	batch: ['batch', 'batches']
};

const ALIAS_MAP = new Map<string, UnitId>(
	UNIT_IDS.flatMap((id) => ALIASES[id].map((a) => [a, id] as const))
);

export function parseUnit(text: string): UnitId | null {
	const cleaned = text.trim().replace(/\.$/, '').trim();
	if (cleaned === 'T') return 'tbsp';
	// A period inside ("fl. oz", "Fl.Oz") counts as a space.
	return (
		ALIAS_MAP.get(cleaned.toLowerCase().replace(/\./g, ' ').replace(/\s+/g, ' ').trim()) ?? null
	);
}

export function formatQty(n: number): string {
	const rounded = (Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-9)) / 100;
	return String(rounded === 0 ? 0 : rounded);
}
