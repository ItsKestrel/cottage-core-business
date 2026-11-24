import { openDb, type AppDb } from '../../src/lib/server/db';
import { applyImport, parseCsv, previewImport } from '../../src/lib/server/inventory/csv';
import { createItem, listItems, listPackages, getItem } from '../../src/lib/server/inventory/items';
import { listMovements } from '../../src/lib/server/inventory/ledger';

let db: AppDb;
beforeEach(() => {
	db = openDb(':memory:');
});

const FILE = [
	'name,package size,unit,cost',
	'"Flour, all-purpose",5,lbs,$4.99',
	'Sugar,4,Pounds,3.20',
	'Vanilla,8,fl oz,"1,299.00"',
	'Salt,26,bushel,1',
	' sugar ,1,kg,2'
].join('\n');

describe('parseCsv', () => {
	it('handles BOM, CRLF, quotes and blank lines', () => {
		expect(parseCsv('\uFEFFname,unit\r\n"Flour, all-purpose",lb\r\n\r\n"say ""hi""",g')).toEqual([
			['name', 'unit'],
			['Flour, all-purpose', 'lb'],
			['say "hi"', 'g']
		]);
	});
	it('handles CR endings and quoted newlines', () => {
		expect(parseCsv('a,b\rc,"x\ny"\r')).toEqual([
			['a', 'b'],
			['c', 'x\ny']
		]);
	});
});

describe('previewImport', () => {
	it('reports a missing header', () => {
		const r = previewImport(db, 'name,package size,unit\nFlour,5,lb');
		expect(r.headerError).toMatch(/cost/);
		expect(r.lines).toEqual([]);
	});

	it('classifies rows', () => {
		const { lines } = previewImport(db, FILE);
		const by = (row: number) => lines.find((l) => l.row === row)!;
		expect(by(2)).toMatchObject({ status: 'new', unit: 'lb', costCents: 499 });
		expect(by(3).status).toBe('error');
		expect(by(3).errors).toContain('Listed twice in this file');
		expect(by(6).errors).toContain('Listed twice in this file');
		expect(by(4)).toMatchObject({ status: 'new', costCents: 129900, unit: 'floz' });
		expect(by(5).errors).toContain('Unknown unit "bushel"');
	});

	it('keeps fractional cents and reports row numbers past blank lines', () => {
		const { lines } = previewImport(db, 'name,size,unit,price\n\nSpice,1,oz,0.125');
		expect(lines[0]).toMatchObject({ row: 3, costCents: 12.5 });
	});

	it('matches existing items and checks dimension', () => {
		const flour = createItem(db, {
			name: 'Flour, All-Purpose',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		const head = 'name,package size,unit,cost\n';
		const ok = previewImport(db, head + '"Flour, all-purpose",2,kg,3').lines[0];
		expect(ok).toMatchObject({ status: 'update', existingItemId: flour.id });
		const bad = previewImport(db, head + '"flour, all-purpose",1,cup,1').lines[0];
		expect(bad.status).toBe('error');
		expect(bad.errors).toContain('Existing item is measured by weight');
	});
});

describe('applyImport', () => {
	it('imports valid rows, then re-imports as an update', () => {
		const now = Date.now();
		expect(applyImport(db, FILE, null, now)).toEqual({ created: 2, updated: 0, skipped: 3 });
		const all = listItems(db);
		expect(all.map((i) => i.name)).toEqual(['Flour, all-purpose', 'Vanilla']);
		const flour = all[0];
		expect(flour.avgCostCentsPerBase * 453.59237).toBeCloseTo(499 / 5, 6);
		expect(listPackages(db, flour.id).map((p) => p.label)).toEqual(['5 lb']);

		const again = applyImport(
			db,
			'name,package size,unit,cost,category,kind,on hand\n"Flour, all-purpose",5,lb,6.00,,,20',
			null,
			now + 1000
		);
		expect(again).toEqual({ created: 0, updated: 1, skipped: 0 });
		expect(listPackages(db, flour.id)).toHaveLength(1);
		const after = getItem(db, flour.id)!;
		const opening = listMovements(db, flour.id).find((m) => m.type === 'opening')!;
		expect(opening.unitCostCents! * 453.59237).toBeCloseTo(120, 6);
		expect(after.onHandBase).toBeCloseTo(20 * 453.59237, 6);
		expect((after.avgCostCentsPerBase * 453.59237) / 100).toBeCloseTo(1.099, 3);
	});

	it('updates minimum and category only when given', () => {
		const it = createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			category: 'Dry',
			dimension: 'mass',
			displayUnit: 'lb',
			minimum: 3
		});
		applyImport(db, 'name,package size,unit,cost\nSugar,4,lb,3', null, Date.now());
		const a = getItem(db, it.id)!;
		expect(a.category).toBe('Dry');
		expect(a.minimumBase).toBeCloseTo(3 * 453.59237, 6);
		applyImport(
			db,
			'name,package size,unit,cost,category,minimum\nSugar,4,lb,3,Baking,500',
			null,
			Date.now()
		);
		const b = getItem(db, it.id)!;
		expect(b.category).toBe('Baking');
		expect(b.minimumBase).toBeCloseTo(500 * 453.59237, 3);
		expect(b.displayUnit).toBe('lb');
	});
});
