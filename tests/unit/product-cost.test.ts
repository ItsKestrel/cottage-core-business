import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { items } from '../../src/lib/core/db/schema';
import { createItem } from '../../src/lib/core/inventory/items';
import { createProduct } from '../../src/lib/core/products/products';
import {
	lineChoices,
	productCost,
	productCostLines,
	productLines,
	saveProductLines
} from '../../src/lib/core/products/contents';
import { packCost, type CostLine } from '../../src/lib/product-cost';
import { parseAmount } from '../../src/lib/amount';
import { openTestDb } from './helpers/db';

const countUnits = { dimension: 'count', gramsPerMl: null, gramsPerEach: null, basePerBatch: null };
const massUnits = { dimension: 'mass', gramsPerMl: null, gramsPerEach: null, basePerBatch: null };
const cl = (over: Partial<CostLine>): CostLine => ({
	key: 'k',
	kind: 'content',
	qty: 1,
	unit: 'each',
	units: countUnits as CostLine['units'],
	centsPerBase: 1,
	costIncomplete: false,
	...over
});

describe('packCost', () => {
	it('returns null with no content line', () => {
		expect(packCost([cl({ kind: 'packaging' })])).toBeNull();
	});

	it('sums contents and packaging', () => {
		const r = packCost([
			cl({ key: 'a', qty: 6, centsPerBase: 80 }),
			cl({ key: 'b', kind: 'packaging', qty: 1, centsPerBase: 120 })
		]);
		expect(r).toEqual({
			cents: 600,
			incomplete: false,
			lines: [
				{ key: 'a', cents: 480 },
				{ key: 'b', cents: 120 }
			]
		});
	});

	it('converts units', () => {
		const r = packCost([
			cl({ qty: 0.5, unit: 'kg', units: massUnits as CostLine['units'], centsPerBase: 0.4 })
		]);
		expect(r!.cents).toBeCloseTo(200);
		expect(r!.incomplete).toBe(false);
	});

	it('an unknown-cost line marks incomplete and keeps the partial sum', () => {
		const r = packCost([
			cl({ key: 'a', qty: 6, centsPerBase: 80 }),
			cl({ key: 'b', kind: 'packaging', centsPerBase: 0, costIncomplete: true })
		]);
		expect(r).toMatchObject({ cents: 480, incomplete: true });
		expect(r!.lines[1].cents).toBeNull();
	});

	it('a known $0 line (a No cost item) leaves the pack complete', () => {
		const r = packCost([
			cl({ key: 'a', qty: 6, centsPerBase: 80 }),
			cl({ key: 'b', kind: 'packaging', centsPerBase: 0, costIncomplete: false })
		]);
		expect(r).toMatchObject({ cents: 480, incomplete: false });
		expect(r!.lines[1].cents).toBe(0);
	});

	it('an unconvertible unit marks incomplete', () => {
		const r = packCost([cl({ unit: 'g', centsPerBase: 5 })]);
		expect(r).toMatchObject({ cents: 0, incomplete: true });
		expect(r!.lines[0].cents).toBeNull();
	});

	it('a blank amount marks incomplete', () => {
		const r = packCost([cl({ qty: null })]);
		expect(r!.incomplete).toBe(true);
		expect(r!.lines[0].cents).toBeNull();
	});
});

describe('productCost over the server', () => {
	it('matches packCost built from lineChoices and the lines', async () => {
		const db = await openTestDb();
		const pid = (
			await createProduct(db, {
				name: 'Box',
				priceCents: 1800,
				taxable: true,
				forSale: true
			})
		).id;
		const mk = async (name: string, kind: 'made' | 'packaging', cents: number) => {
			const id = (await createItem(db, { name, kind, dimension: 'count', displayUnit: 'each' })).id;
			await db.update(items).set({ avgCostCentsPerBase: cents }).where(eq(items.id, id)).run();
			return id;
		};
		const cookie = await mk('Cookie', 'made', 10);
		const box = await mk('Box item', 'packaging', 50);
		const none = await mk('Bag', 'packaging', 0);
		const d = (kind: 'content' | 'packaging', itemId: string, amount: string) => ({
			key: 'k' + itemId,
			kind,
			itemId,
			amount,
			unit: 'each'
		});
		await saveProductLines(db, pid, [
			d('content', cookie, '12'),
			d('packaging', box, '1'),
			d('packaging', none, '1')
		]);
		const { contentChoices, packagingChoices } = await lineChoices(db);
		const choices = [...contentChoices, ...packagingChoices];
		const lines = await productLines(db, pid);
		const built: CostLine[] = lines.map((l) => {
			const c = choices.find((x) => x.id === l.itemId)!;
			return {
				key: l.id,
				kind: l.kind,
				qty: parseAmount(l.amountText),
				unit: l.unit,
				units: c.units,
				centsPerBase: c.centsPerBase,
				costIncomplete: c.costIncomplete
			};
		});
		const expected = packCost(built)!;
		expect(await productCost(db, pid)).toEqual({
			centsPerPack: expected.cents,
			incomplete: expected.incomplete
		});
		expect(expected).toMatchObject({ cents: 170, incomplete: true });
		const perLine = await productCostLines(db, pid);
		expect(perLine.map((l) => l.cents).sort()).toEqual([50, 120, null].sort());
	});

	it('productCostLines is empty with no contents', async () => {
		const db = await openTestDb();
		const pid = (
			await createProduct(db, {
				name: 'Empty',
				priceCents: 100,
				taxable: true,
				forSale: true
			})
		).id;
		expect(await productCostLines(db, pid)).toEqual([]);
	});
});
