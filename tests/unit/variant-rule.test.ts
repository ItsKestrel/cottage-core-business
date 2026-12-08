import { describe, expect, it } from 'vitest';
import { UNITS } from '../../src/lib/units';
import {
	ParentDraw,
	parentBaseOf,
	variantLive,
	variantUnits,
	type VariantOf
} from '../../src/lib/variants';

const COUNT = new Set(['egg', 'lemon']);
const draw = () => new ParentDraw((id) => COUNT.has(id));

// One lemon gives 1 tbsp of zest and 3 tbsp of juice; one egg gives one yolk and one white.
const ZEST = UNITS.tbsp.toBase;
const JUICE = 3 * UNITS.tbsp.toBase;

describe("the spec's examples", () => {
	it('3 yolks and 3 whites take 3 eggs', () => {
		const d = draw();
		expect(d.take('egg', parentBaseOf(3, 1))).toBe(3);
		expect(d.take('egg', parentBaseOf(3, 1))).toBe(0);
	});

	it('3 yolks and 6 whites take 6 eggs', () => {
		const d = draw();
		expect(d.take('egg', 3)).toBe(3);
		expect(d.take('egg', 6)).toBe(3);
	});

	it('the zest of 2 lemons and the juice of 1 take 2 lemons', () => {
		const d = draw();
		expect(d.take('lemon', parentBaseOf(2 * UNITS.tbsp.toBase, ZEST))).toBe(2);
		expect(d.take('lemon', parentBaseOf(3 * UNITS.tbsp.toBase, JUICE))).toBe(0);
	});

	it('2 batches needing ⅔ lemon each take 2 lemons', () => {
		expect(draw().take('lemon', (2 / 3) * 2)).toBe(2);
	});

	it('a count parent rounds up, but not a hair over a whole one', () => {
		const d = draw();
		expect(d.take('egg', 0.5)).toBe(1);
		expect(d.take('egg', 1 + 1e-12)).toBe(0);
	});

	it('a mass parent is not rounded', () => {
		// 1 g of butter gives 0.8 g of ghee.
		expect(draw().take('butter', parentBaseOf(100, 0.8))).toBeCloseTo(125, 9);
	});

	it('parents are kept apart', () => {
		const d = draw();
		expect(d.take('egg', 3)).toBe(3);
		expect(d.take('lemon', 1)).toBe(1);
	});
});

it('a variant converts only within its own measure', () => {
	expect(variantUnits({ dimension: 'volume' })).toEqual({
		dimension: 'volume',
		gramsPerMl: null,
		gramsPerEach: null,
		basePerBatch: null
	});
});

describe('the editor’s variant lines', () => {
	const egg: VariantOf = {
		dimension: 'count',
		parentId: 'egg',
		parentName: 'Egg',
		yieldBase: 1,
		countParent: true,
		needsYield: false,
		units: { dimension: 'count', gramsPerMl: null, gramsPerEach: null, basePerBatch: null },
		displayUnit: 'each',
		centsPerBase: 30,
		hasCost: true,
		onHandBase: 4,
		untracked: false
	};

	it('costs the parent once across its variant lines', () => {
		const d = draw();
		const yolks = variantLive('Egg yolk', egg, 3, 'each', d);
		const whites = variantLive('Egg white', egg, 6, 'each', d);
		expect(yolks.cost).toEqual({
			kind: 'ingredient',
			qtyBase: 3,
			per: 'batch',
			centsPerBase: 30,
			hasCost: true
		});
		expect(whites.cost).toMatchObject({ qtyBase: 3 });
		expect(yolks.warn).toMatchObject({
			itemId: 'egg',
			itemName: 'Egg',
			unit: 'each',
			onHandBase: 4,
			variant: { name: 'Egg yolk', parentBase: 3, countParent: true }
		});
		expect(variantLive('Egg white', egg, 2, 'each', d).cost.qtyBase).toBe(0);
	});

	it('can’t work out a line whose yield needs entering again', () => {
		const line = variantLive('Egg yolk', { ...egg, needsYield: true }, 3, 'each', draw());
		expect(line.cost.qtyBase).toBeNull();
		expect(line.warn.variant?.parentBase).toBeNull();
	});
});
