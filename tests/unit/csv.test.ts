import type { CoreDb } from '../../src/lib/core/db/types';
import { applyImport, parseCsv, previewImport } from '../../src/lib/core/inventory/csv';
import {
	archiveItem,
	createItem,
	listItems,
	listPackages,
	getItem
} from '../../src/lib/core/inventory/items';
import { listMovements, recordOpening } from '../../src/lib/core/inventory/ledger';
import { openTestDb } from './helpers/db';

let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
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
	it('reports a missing header', async () => {
		const r = await previewImport(db, 'name,package size,unit\nFlour,5,lb');
		expect(r.headerError).toMatch(/cost/);
		expect(r.lines).toEqual([]);
	});

	it('classifies rows', async () => {
		const { lines } = await previewImport(db, FILE);
		const by = (row: number) => lines.find((l) => l.row === row)!;
		expect(by(2)).toMatchObject({ status: 'new', unit: 'lb', costCents: 499 });
		expect(by(3).status).toBe('error');
		expect(by(3).errors).toContain('Listed twice in this file');
		expect(by(6).errors).toContain('Listed twice in this file');
		expect(by(4)).toMatchObject({ status: 'new', costCents: 129900, unit: 'floz' });
		expect(by(5).errors).toContain('Unknown unit "bushel"');
	});

	it('keeps fractional cents and reports row numbers past blank lines', async () => {
		const { lines } = await previewImport(db, 'name,size,unit,price\n\nSpice,1,oz,0.125');
		expect(lines[0]).toMatchObject({ row: 3, costCents: 12.5 });
	});

	it('rejects kind made on import', async () => {
		const { lines } = await previewImport(
			db,
			'name,package size,unit,cost,kind\nCookies,1,each,1,made'
		);
		expect(lines[0].status).toBe('error');
		expect(lines[0].errors).toContain('Kind must be ingredient, packaging or supply');
	});

	it('matches existing items and checks dimension', async () => {
		const flour = await createItem(db, {
			name: 'Flour, All-Purpose',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		const head = 'name,package size,unit,cost\n';
		const ok = (await previewImport(db, head + '"Flour, all-purpose",2,kg,3')).lines[0];
		expect(ok).toMatchObject({ status: 'update', existingItemId: flour.id });
		const bad = (await previewImport(db, head + '"flour, all-purpose",1,cup,1')).lines[0];
		expect(bad.status).toBe('error');
		expect(bad.errors).toContain('Existing item is measured by weight');
	});
});

describe('previewImport number handling', () => {
	const head = 'name,package size,unit,cost,on hand,minimum\n';
	const one = async (row: string) => (await previewImport(db, head + row)).lines[0];

	it('rejects decimal commas but accepts thousands groups', async () => {
		const a = await one('Honey,1,lb,"4,99",,');
		expect(a.status).toBe('error');
		expect(a.errors.join()).toMatch(/Use a dot for decimals, e\.g\. 4\.99/);
		expect(await one('Honey,1,lb,"1,299.00",,')).toMatchObject({
			status: 'new',
			costCents: 129900
		});
		const b = await one('Honey,"1,5",lb,3,,');
		expect(b.status).toBe('error');
		expect(b.errors.join()).toMatch(/Use a dot for decimals/);
	});

	it('rejects absurdly large numbers', async () => {
		const l = await one(`Honey,${'9'.repeat(400)},lb,3,,`);
		expect(l.status).toBe('error');
		expect(l.packageSize).toBeNull();
		expect((await one(`Honey,1,lb,${'9'.repeat(400)},,`)).status).toBe('error');
		expect((await one(`Honey,1,lb,1,${'9'.repeat(400)},`)).status).toBe('error');
	});

	it('says negatives must be 0 or more and leaves unparsed cells blank', async () => {
		const l = await one('Honey,x,bushel,y,-1,-2');
		expect(l.errors).toContain('On hand must be 0 or more');
		expect(l.errors).toContain('Minimum must be 0 or more');
		expect([l.packageSize, l.costCents, l.unit]).toEqual([null, null, null]);
	});

	it('flags an unclosed quote instead of swallowing the file', async () => {
		const { lines } = await previewImport(
			db,
			'name,package size,unit,cost\nFlour,1,lb,1\n"Bad,1,lb,1\nx,1,lb,1'
		);
		expect(lines[0].status).toBe('new');
		expect(lines[1].status).toBe('error');
		expect(lines[1].errors).toContain('Unclosed quote starting on row 3');
	});
});

describe('applyImport', () => {
	it('sets on hand (not adds) for an existing item', async () => {
		const flour = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		const now = Date.now();
		await recordOpening(db, {
			itemId: flour.id,
			qtyBase: 10 * 453.59237,
			unitCostCents: 0.2,
			occurredAt: now - 5000,
			userId: null
		});
		await applyImport(db, 'name,package size,unit,cost,on hand\nFlour,5,lb,5.00,20', null, now);
		const after = (await getItem(db, flour.id))!;
		expect(after.onHandBase).toBeCloseTo(20 * 453.59237, 6);
		expect(after.avgCostCentsPerBase).toBeCloseTo((0.2 + 100 / 453.59237) / 2, 6);
		const count = (await listMovements(db, flour.id)).find((m) => m.type === 'adjustment')!;
		expect(count.countedBase).toBeCloseTo(20 * 453.59237, 6);
	});

	it('imports valid rows, then re-imports as an update', async () => {
		const now = Date.now();
		expect(await applyImport(db, FILE, null, now)).toEqual({ created: 2, updated: 0, skipped: 3 });
		const all = await listItems(db);
		expect(all.map((i) => i.name)).toEqual(['Flour, all-purpose', 'Vanilla']);
		const flour = all[0];
		expect(flour.avgCostCentsPerBase * 453.59237).toBeCloseTo(499 / 5, 6);
		expect((await listPackages(db, flour.id)).map((p) => p.label)).toEqual(['5 lb']);

		const again = await applyImport(
			db,
			'name,package size,unit,cost,category,kind,on hand\n"Flour, all-purpose",5,lb,6.00,,,20',
			null,
			now + 1000
		);
		expect(again).toEqual({ created: 0, updated: 1, skipped: 0 });
		expect(await listPackages(db, flour.id)).toHaveLength(1);
		const after = (await getItem(db, flour.id))!;
		const opening = (await listMovements(db, flour.id))
			.filter((m) => m.type === 'cost_override')
			.find((m) => m.unitCostCents! * 453.59237 > 110)!;
		expect(opening.unitCostCents! * 453.59237).toBeCloseTo(120, 6);
		expect(after.onHandBase).toBeCloseTo(20 * 453.59237, 6);
		expect((after.avgCostCentsPerBase * 453.59237) / 100).toBeCloseTo(1.099, 3);
	});

	it('updates minimum and category only when given', async () => {
		const it = await createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			category: 'Dry',
			dimension: 'mass',
			displayUnit: 'lb',
			minimum: 3
		});
		await applyImport(db, 'name,package size,unit,cost\nSugar,4,lb,3', null, Date.now());
		const a = (await getItem(db, it.id))!;
		expect(a.category).toBe('Dry');
		expect(a.minimumBase).toBeCloseTo(3 * 453.59237, 6);
		await applyImport(
			db,
			'name,package size,unit,cost,category,minimum\nSugar,4,lb,3,Baking,500',
			null,
			Date.now()
		);
		const b = (await getItem(db, it.id))!;
		expect(b.category).toBe('Baking');
		expect(b.minimumBase).toBeCloseTo(500 * 453.59237, 3);
		expect(b.displayUnit).toBe('lb');
	});
});

describe('archived name in import', () => {
	it('says the item is archived and links to it', async () => {
		const it0 = await createItem(db, {
			name: 'Cocoa',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		});
		await archiveItem(db, it0.id);
		const { lines } = await previewImport(db, 'name,package size,unit,cost\ncocoa,1,lb,5');
		expect(lines[0].status).toBe('error');
		expect(lines[0].errors).toContain(
			'An archived item has this name - restore it from Inventory > Archived'
		);
		expect(lines[0].archivedItemId).toBe(it0.id);
	});
});
