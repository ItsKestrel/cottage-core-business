import { createOwner } from '../../src/lib/server/users';
import { eq, sql } from 'drizzle-orm';
import {
	makeSessionLines,
	makeSessions,
	packLines,
	packs,
	stockMovements
} from '../../src/lib/core/db/schema';
import { addPackage, createItem, getItem, listItems } from '../../src/lib/core/inventory/items';
import { recordDerivedMovement } from '../../src/lib/core/inventory/ledger';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveRecipe } from '../../src/lib/core/recipes/recipes';
import { createLot, getLot } from '../../src/lib/core/kitchen/lots';
import { lots } from '../../src/lib/core/db/schema';
import { insertSession, recipeDraft, stageDraft } from './recipe-fixtures';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { attachBarcode, findByBarcode } from '../../src/lib/core/inventory/barcodes';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions, load } from '../../src/routes/(app)/inventory/[id]/+page.server';
import { actions as editActions } from '../../src/routes/(app)/inventory/[id]/edit/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { memoryFiles } from './helpers/memory-files';

type Fn = (e: unknown) => Promise<any>;

function form(values: Record<string, string>) {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return new Request('http://localhost/x', { method: 'POST', body: fd });
}

let ownerId: string;
let itemId: string;
beforeEach(async () => {
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'sam',
			displayName: 'Sam',
			password: 'password123',
			pin: '1234',
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	itemId = (
		await createItem(db, {
			name: 'Sugar',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb'
		})
	).id;
});

/** A stand-in for the request's cookies: what an action sets, the next load reads. */
const jar = new Map<string, string>();
const cookies = {
	get: (n: string) => jar.get(n),
	set: (n: string, v: string) => void jar.set(n, v),
	delete: (n: string) => void jar.delete(n)
};
const act = (name: string, values: Record<string, string>, id = itemId) =>
	(actions[name] as unknown as Fn)({
		request: form(values),
		params: { id },
		locals: { user: { id: ownerId } },
		cookies,
		url: new URL('http://localhost/inventory/' + id)
	});
const page = async (query = '', id = itemId) =>
	(load as unknown as Fn)({
		params: { id },
		url: new URL('http://localhost/inventory/' + id + query),
		cookies
	});
/** Purchases ordered by time need distinct millisecond timestamps. */
const tick = () => new Promise((r) => setTimeout(r, 3));
const opening = (over: Record<string, string> = {}) =>
	act('opening', { qty: '10', unit: 'lb', cost: '0.80', ...over });
const saveValues = (over: Record<string, string> = {}) => ({
	name: 'Sugar',
	kind: 'ingredient',
	category: '',
	dimension: 'mass',
	displayUnit: 'lb',
	gramsPerCup: '',
	gramsPerEach: '',
	minimum: '',
	costWindow: '',
	...over
});

describe('made items have no opening or set cost', () => {
	it('refuses opening stock and a set cost on a made item', async () => {
		const made = (
			await createItem(db, {
				name: 'Cookie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const open = await act('opening', { qty: '2', unit: 'batch', cost: '5' }, made);
		expect(open.status).toBe(400);
		expect(open.data.fields.qty).toBe('Made items are counted by lot');
		const cost = await act('setCost', { cost: '5' }, made);
		expect(cost.status).toBe(400);
		expect(cost.data.fields.cost).toBe('A made item costs what went into its lots');
		expect(await getItem(db, made)).toMatchObject({ onHandBase: 0, avgCostCentsPerBase: 0 });
	});
});

describe('item detail', () => {
	it('keeps a same-site back link and drops any other', async () => {
		expect((await page()).back).toBeNull();
		expect((await page('?back=%2Frecipes%2Fr1')).back).toBe('/recipes/r1');
		expect((await page('?back=https%3A%2F%2Fevil.example')).back).toBeNull();
	});

	it('404s for an unknown id', async () => {
		await expect(page('', 'nope')).rejects.toMatchObject({ status: 404 });
	});

	it('an item below zero is flagged', async () => {
		expect((await page()).item.isNegative).toBe(false);
		await recordDerivedMovement(db, {
			itemId,
			type: 'make',
			qtyBase: -5,
			unitCostCents: null,
			occurredAt: Date.now(),
			createdBy: null
		});
		expect((await page()).item.isNegative).toBe(true);
	});

	it('rejects cups on a mass item without density', async () => {
		const r = await opening({ qty: '2', unit: 'cup' });
		expect(r.status).toBe(400);
		expect(r.data.action).toBe('opening');
		expect(r.data.fields.unit).toMatch(/1 cup weighs/);
	});

	it('averages opening and set-cost purchases, newest first', async () => {
		await opening();
		await tick();
		await act('setCost', { cost: '1.00' });
		const d = await page();
		expect(d.item.costText).toBe('$0.90 / lb');
		expect(d.costExplanation).toBe('$0.90 / lb, average of the last 2 purchases');
		expect(d.movements).toHaveLength(2);
		expect(d.movements[0].type).toBe('Cost set by hand');
		expect(d.movements[1].type).toBe('Opening stock');
		expect(d.costBasis).toHaveLength(2);
	});

	it('does not round per-unit costs before converting', async () => {
		await opening({ qty: '1', unit: 'oz', cost: '0.045' });
		const row = (await getItem(db, itemId))!;
		expect(row.avgCostCentsPerBase).toBeCloseTo(4.5 / 28.349523125, 10);
	});

	it('void needs a reason, then restores the cost and shows voided rows on request', async () => {
		await opening();
		await tick();
		await act('setCost', { cost: '1.00' });
		const id = (await page()).movements[0].id;
		const bad = await act('void', { id, reason: '  ' });
		expect(bad.status).toBe(400);
		expect(bad.data.fields).toHaveProperty('reason');
		await act('void', { id, reason: 'typo' });
		const d = await page();
		expect(d.item.costText).toBe('$0.80 / lb');
		expect(d.movements).toHaveLength(1);
		const all = await page('?voided=1');
		expect(all.movements).toHaveLength(2);
		expect(all.movements.find((m: any) => m.voided)).toMatchObject({ voidReason: 'typo' });
	});

	it('adds and archives packages', async () => {
		await act('addPackage', { size: '25', unit: 'lb', label: '' });
		let d = await page();
		expect(d.packages.map((p: any) => p.label)).toEqual(['25 lb']);
		await act('archivePackage', { id: d.packages[0].id });
		d = await page();
		expect(d.packages).toHaveLength(0);
	});

	it('rejects an opening date in the future', async () => {
		const r = await opening({ date: '2999-01-01' });
		expect(r.status).toBe(400);
		expect(r.data.fields.occurredAt).toBe("Date can't be in the future");
		expect((await getItem(db, itemId))!.onHandBase).toBe(0);
	});

	it('stores a chosen opening date as local noon in the business time zone', async () => {
		await db.run(sql`update settings set timezone = 'America/New_York'`);
		await opening({ date: '2026-01-15' });
		const d = await page();
		expect(d.movements[0].date).toBe('Jan 15, 2026');
		const row = (await db.select().from(stockMovements).get())!;
		expect(row.occurredAt).toBe(Date.UTC(2026, 0, 15, 17));
		expect((await opening({ date: '2026-02-30' })).data.fields).toHaveProperty('occurredAt');
	});

	it('will not void a movement or archive a package of another item', async () => {
		const other = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb'
			})
		).id;
		await act('opening', { qty: '1', unit: 'lb', cost: '1' }, other);
		await act('addPackage', { size: '5', unit: 'lb', label: '' }, other);
		const od = await page('', other);
		const v = await act('void', { id: od.movements[0].id, reason: 'x' });
		expect(v.status).toBe(400);
		expect(v.data.fields).toHaveProperty('id');
		const a = await act('archivePackage', { id: od.packages[0].id });
		expect(a.status).toBe(400);
		expect((await page('', other)).movements).toHaveLength(1);
		expect((await page('', other)).packages).toHaveLength(1);
	});
});

describe('item page tabs', () => {
	it('the item page load says which tab is shown', async () => {
		expect((await page('?tab=packages')).tab).toBe('packages');
		expect((await page('?tab=lots')).tab).toBe('overview');
		expect((await page()).tab).toBe('overview');
		const made = (
			await createItem(db, {
				name: 'Dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		expect((await page('', made)).tab).toBe('lots');
	});
});

describe('purchases from an expense', () => {
	it('shows the store and refuses to void the purchase row', async () => {
		const pkg = (await addPackage(db, itemId, { size: 10, unit: 'lb' })).id;
		const dir = mkdtempSync(join(tmpdir(), 'item-exp-'));
		const { id: expenseId } = await recordExpense(
			db,
			memoryFiles(),
			{
				spentOn: '',
				amountCents: 800,
				categoryId: null,
				payee: 'Costco',
				lines: [{ kind: 'stock', itemId, packageId: pkg, count: 1, priceEachCents: 800 }],
				userId: ownerId
			},
			{ timeZone: 'UTC' }
		);
		rmSync(dir, { recursive: true, force: true });
		const data = await page();
		expect(data.costBasis[0]).toMatchObject({ type: 'Purchase', store: 'Costco', expenseId });
		const row = data.movements.find((m: any) => m.type === 'Purchase');
		expect(row.expenseId).toBe(expenseId);
		const r = await act('void', { id: row.id, reason: 'oops' });
		expect(r.status).toBe(400);
		expect(r.data.fields.movement).toMatch(/void the expense instead/);
	});
});

describe('rows from make sessions and packs', () => {
	it('link to their session or pack instead of offering a void', async () => {
		await opening();
		const sessionId = crypto.randomUUID();
		const packId = crypto.randomUUID();
		const makeLineId = crypto.randomUUID();
		const packLineId = crypto.randomUUID();
		// The rows read here only need ids; skip the recipe and product they would point at.
		await db.run(sql`pragma foreign_keys = OFF`);
		await db
			.insert(makeSessions)
			.values({
				id: sessionId,
				recipeId: 'r',
				recipeName: 'Fudge',
				batches: 1,
				costCents: 0,
				costIncomplete: false,
				occurredAt: 1,
				createdAt: 1
			})
			.run();
		await db
			.insert(makeSessionLines)
			.values({ id: makeLineId, sessionId, position: 0, kind: 'ingredient' })
			.run();
		await db
			.insert(packs)
			.values({
				id: packId,
				productId: 'p',
				productName: 'Fudge',
				packs: 1,
				location: 'fresh',
				costCents: 0,
				costIncomplete: false,
				occurredAt: 1,
				createdAt: 1
			})
			.run();
		await db
			.insert(packLines)
			.values({
				id: packLineId,
				packId,
				position: 0,
				kind: 'content',
				itemName: 'x',
				qty: 1,
				unit: 'g'
			})
			.run();
		await db.run(sql`pragma foreign_keys = ON`);
		await recordDerivedMovement(db, {
			itemId,
			type: 'make',
			qtyBase: -10,
			unitCostCents: null,
			occurredAt: Date.now(),
			createdBy: null,
			makeLineId
		});
		await recordDerivedMovement(db, {
			itemId,
			type: 'pack',
			qtyBase: -5,
			unitCostCents: null,
			occurredAt: Date.now(),
			createdBy: null,
			packLineId
		});
		const data = await page();
		const makeRow = data.movements.find((m: any) => m.type === 'Used in a make session');
		const packRow = data.movements.find((m: any) => m.type === 'Packed');
		expect(makeRow).toMatchObject({ sessionId, packId: null });
		expect(packRow).toMatchObject({ sessionId: null, packId });
		const r = await act('void', { id: makeRow.id, reason: 'oops' });
		expect(r.status).toBe(400);
		expect(r.data.fields.movement).toBe('This came from a make session - void the session instead');
		const b = await act('void', { id: packRow.id, reason: 'oops' });
		expect(b.data.fields.movement).toBe('This came from a pack - void the pack instead');
	});
});

describe('package barcodes', () => {
	const otherItem = async () =>
		(
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb'
			})
		).id;

	it('addBarcode attaches and the page lists it', async () => {
		const pkg = (await addPackage(db, itemId, { size: 4, unit: 'lb' })).id;
		const r = await act('addBarcode', { packageId: pkg, barcode: '036000291452' });
		expect(r).toEqual({ action: 'addBarcode', ok: true });
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(pkg);
		const d = await page();
		expect(d.packages[0].barcodes).toEqual([{ code: '0036000291452', text: '036000291452' }]);
	});

	it('addBarcode refuses a bad code with fields.barcode', async () => {
		const pkg = (await addPackage(db, itemId, { size: 4, unit: 'lb' })).id;
		const r = await act('addBarcode', { packageId: pkg, barcode: '036000291453' });
		expect(r.status).toBe(400);
		expect(r.data).toMatchObject({
			action: 'addBarcode',
			fields: { barcode: "That barcode didn't read right - try again" },
			values: { packageId: pkg, barcode: '036000291453' }
		});
	});

	it("addBarcode for another item's package fails with Not found", async () => {
		const pkg = (await addPackage(db, await otherItem(), { size: 5, unit: 'lb' })).id;
		const r = await act('addBarcode', { packageId: pkg, barcode: '036000291452' });
		expect(r.status).toBe(400);
		expect(r.data.fields.id).toBe('Not found');
		expect(await findByBarcode(db, '0036000291452')).toBeNull();
	});

	it('addPackage with a barcode attaches it', async () => {
		const r = await act('addPackage', {
			size: '10',
			unit: 'lb',
			label: '',
			barcode: '4006381333931'
		});
		expect(r).toEqual({ action: 'addPackage', ok: true });
		const d = await page();
		expect(d.packages).toHaveLength(1);
		expect(d.packages[0].barcodes).toEqual([{ code: '4006381333931', text: '4006381333931' }]);
	});

	it('addPackage with a taken barcode fails with fields.barcode and creates no package', async () => {
		const flourPkg = (await addPackage(db, await otherItem(), { size: 5, unit: 'lb' })).id;
		await attachBarcode(db, flourPkg, '036000291452');
		const r = await act('addPackage', {
			size: '10',
			unit: 'lb',
			label: '',
			barcode: '036000291452'
		});
		expect(r.status).toBe(400);
		expect(r.data.action).toBe('addPackage');
		expect(r.data.fields.barcode).toBe('This barcode is already on Flour, 5 lb');
		expect((await page()).packages).toHaveLength(0);
	});

	it('addPackage with a blank barcode just adds the package', async () => {
		const r = await act('addPackage', { size: '10', unit: 'lb', label: '', barcode: ' ' });
		expect(r).toEqual({ action: 'addPackage', ok: true });
		expect((await page()).packages[0].barcodes).toEqual([]);
	});

	it('removeBarcode detaches', async () => {
		const pkg = (await addPackage(db, itemId, { size: 4, unit: 'lb' })).id;
		await attachBarcode(db, pkg, '036000291452');
		const r = await act('removeBarcode', { packageId: pkg, code: '0036000291452' });
		expect(r).toEqual({ action: 'removeBarcode', ok: true });
		expect(await findByBarcode(db, '0036000291452')).toBeNull();
		expect((await page()).packages[0].barcodes).toEqual([]);
	});

	it("removeBarcode for another item's package fails with Not found", async () => {
		const pkg = (await addPackage(db, await otherItem(), { size: 5, unit: 'lb' })).id;
		await attachBarcode(db, pkg, '036000291452');
		const r = await act('removeBarcode', { packageId: pkg, code: '0036000291452' });
		expect(r.status).toBe(400);
		expect(r.data.fields.id).toBe('Not found');
		expect((await findByBarcode(db, '0036000291452'))?.packageId).toBe(pkg);
	});
});

describe('made item page', () => {
	async function madeItem(): Promise<{ itemId: string; recipeId: string; sessionId: string }> {
		const recipeId = await saveRecipe(
			db,
			recipeDraft({ name: 'Cookies', stages: [stageDraft({ countLabel: 'cookie' })] })
		);
		const item = (await listItems(db)).find((i) => i.kind === 'made')!;
		return { itemId: item.id, recipeId, sessionId: await insertSession(db, recipeId) };
	}
	const lotOf = async (m: { itemId: string; sessionId: string }, kit = false) =>
		await createLot(db, {
			itemId: m.itemId,
			sessionId: m.sessionId,
			madeBase: 12,
			basePerBatch: 12,
			unitLabel: 'cookie',
			unitCostCents: 30,
			location: 'fridge',
			kit,
			occurredAt: Date.now(),
			userId: null
		});

	it('lists lots and hides purchases', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		const d = await page('', m.itemId);
		expect(d.made).toMatchObject({ recipeId: m.recipeId, recipeName: 'Cookies' });
		expect(d.made.lots).toHaveLength(1);
		expect(d.made.lots[0]).toMatchObject({
			id: lotId,
			amountText: '12 cookies',
			location: 'fridge'
		});
		expect(d.item.onHandText).toBe('12 cookies');
		expect((await page('', itemId)).made).toBeNull();
	});

	it('toss action writes off a lot', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		const bad = await act('toss', { lotId, reason: '' }, m.itemId);
		expect(bad.status).toBe(400);
		expect(bad.data.fields.reason).toBe('Give a reason');
		await act('toss', { lotId, reason: 'Dropped' }, m.itemId);
		expect((await getLot(db, lotId))?.status).toBe('written_off');
		const d = await page('', m.itemId);
		expect(d.made.lots).toHaveLength(0);
		expect(d.made.closed).toHaveLength(1);
		await act('undoClose', { lotId, reason: 'Oops' }, m.itemId);
		expect((await getLot(db, lotId))?.status).toBe('open');
	});

	it('return action is refused for a non-kit lot', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		const r = await act('returnLot', { lotId }, m.itemId);
		expect(r.status).toBe(400);
		expect(r.data.fields.lot).toBe('Only a prep kit can be returned');
	});

	it('refuses a lot of another item', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		const r = await act('toss', { lotId, reason: 'x' }, itemId);
		expect(r.status).toBe(400);
		expect((await getLot(db, lotId))?.status).toBe('open');
	});

	it('move and count change a lot', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		await act('moveLot', { lotId, to: 'freezer' }, m.itemId);
		expect((await getLot(db, lotId))?.location).toBe('freezer');
		await act('countLot', { lotId, qty: '10' }, m.itemId);
		expect((await getLot(db, lotId))?.remainingBase).toBe(10);
	});

	it('movement rows from a lot carry the lot id', async () => {
		const m = await madeItem();
		const lotId = await lotOf(m);
		const d = await page('', m.itemId);
		expect(d.movements.some((x: { lotId: string | null }) => x.lotId === lotId)).toBe(true);
	});
});

describe('change measure', () => {
	let vanilla: string;
	beforeEach(async () => {
		jar.clear();
		vanilla = (
			await createItem(db, {
				name: 'Vanilla',
				kind: 'ingredient',
				dimension: 'volume',
				displayUnit: 'ml'
			})
		).id;
	});
	const stock = () => act('opening', { qty: '250', unit: 'ml', cost: '0.05' }, vanilla);
	const redirected = async (values: Record<string, string>, id = vanilla) => {
		try {
			await (editActions.changeMeasure as unknown as Fn)({
				request: form(values),
				params: { id },
				locals: { user: { id: ownerId } },
				cookies,
				url: new URL('http://localhost/inventory/' + id)
			});
		} catch (e) {
			return e as { status: number; location: string };
		}
		throw new Error('expected a redirect');
	};

	it('reads older history rows in their old unit after an unconverted switch', async () => {
		await stock();
		await tick();
		await redirected({ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' });
		const d = await page('', vanilla);
		expect(d.movements.map((m: any) => m.qtyText)).toContain('+250 ml');
	});

	it('lists packages that need a size, and saves the size to clear the flag', async () => {
		await stock();
		await addPackage(db, vanilla, { size: 100, unit: 'ml' });
		await redirected({ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' });
		const pkg = (await page('', vanilla)).packages[0];
		expect(pkg).toMatchObject({ needsSize: true, sizeText: null });
		const bad = await act('packageSize', { packageId: pkg.id, size: '0' }, vanilla);
		expect(bad.status).toBe(400);
		await act('packageSize', { packageId: pkg.id, size: '90' }, vanilla);
		expect((await page('', vanilla)).packages[0]).toMatchObject({
			needsSize: false,
			sizeText: '90 g'
		});
	});

	it('rewrites an automatic label with the new size, and keeps a typed one', async () => {
		await stock();
		await addPackage(db, vanilla, { size: 250, unit: 'ml' });
		await addPackage(db, vanilla, { size: 500, unit: 'ml', label: 'Big bottle' });
		await redirected({ dimension: 'mass', gramsPerCup: '', gramsPerEach: '' });
		const before = (await page('', vanilla)).packages;
		expect(before.map((p: any) => p.label).sort()).toEqual(['Big bottle', 'Package']);
		for (const p of before) await act('packageSize', { packageId: p.id, size: '90' }, vanilla);
		const after = (await page('', vanilla)).packages;
		expect(after.map((p: any) => p.label).sort()).toEqual(['90 g', 'Big bottle']);
	});

	it('only sets the size of a package that needs one', async () => {
		await addPackage(db, vanilla, { size: 250, unit: 'ml' });
		const pkg = (await page('', vanilla)).packages[0];
		const r = await act('packageSize', { packageId: pkg.id, size: '999' }, vanilla);
		expect(r.status).toBe(400);
		expect((await page('', vanilla)).packages[0].sizeText).toBe('250 ml');
	});
});

describe("add what's on hand", () => {
	const dough = async () =>
		(
			await createItem(db, {
				name: 'Cookie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
	const lotsOf = async (id: string) =>
		await db.select().from(lots).where(eq(lots.itemId, id)).all();

	it('onHand adds a lot in the chosen place', async () => {
		const id = await dough();
		const r = await act('onHand', { qty: '2', location: 'freezer', cost: '', date: '' }, id);
		expect(r).toMatchObject({ action: 'onHand', ok: true });
		const [lot] = await lotsOf(id);
		expect(lot).toMatchObject({
			location: 'freezer',
			remainingBase: 2,
			unitCostCents: null,
			sessionId: null
		});
	});

	it('onHand takes the cost for the whole amount', async () => {
		const id = await dough();
		await act('onHand', { qty: '2', location: 'fridge', cost: '6.00', date: '' }, id);
		expect((await lotsOf(id))[0].unitCostCents).toBe(300);
	});

	it('onHand checks the amount and cost', async () => {
		const id = await dough();
		const r = await act('onHand', { qty: '0', location: 'fridge', cost: 'abc', date: '' }, id);
		expect(r.status).toBe(400);
		expect(r.data.fields.qty).toBe('Enter how much is on hand');
		expect(r.data.fields.cost).toBe('Enter the cost like 4.99, or leave it blank');
		expect(await lotsOf(id)).toHaveLength(0);
	});

	it('the made item page offers a cost per unit, a unit label and a place', async () => {
		const id = await dough();
		const d = await page('', id);
		expect(d.made).toMatchObject({
			costPerUnitCents: null,
			amountLabel: 'batch',
			defaultLocation: 'fridge'
		});
		await act('onHand', { qty: '2', location: 'freezer', cost: '6.00', date: '' }, id);
		expect((await page('', id)).made).toMatchObject({
			costPerUnitCents: 300,
			defaultLocation: 'freezer'
		});
	});
});

describe('variants', () => {
	const lemonId = async () =>
		(
			await createItem(db, {
				name: 'Lemon',
				kind: 'ingredient',
				dimension: 'count',
				displayUnit: 'each',
				countLabel: 'lemon'
			})
		).id;

	it('adds, edits and archives a variant', async () => {
		const lemon = await lemonId();
		const added = await act('addVariant', { name: 'Lemon zest', unit: 'tbsp', gives: '1' }, lemon);
		expect(added).toEqual({ action: 'addVariant', ok: true });
		expect((await page('', lemon)).variantParent).toBe('lemon');
		let variants = (await page('', lemon)).variants;
		expect(variants).toEqual([
			{
				id: expect.any(String),
				name: 'Lemon zest',
				yieldText: '1 lemon gives 1 tbsp',
				unitId: 'tbsp',
				countLabel: null,
				givesInput: '1',
				needsYield: false
			}
		]);
		const id = variants[0].id;
		await act(
			'editVariant',
			{ variantId: id, name: 'Lemon zest', unit: 'tbsp', gives: '2' },
			lemon
		);
		variants = (await page('', lemon)).variants;
		expect(variants[0]).toMatchObject({ yieldText: '1 lemon gives 2 tbsp', givesInput: '2' });
		await act('archiveVariant', { variantId: id }, lemon);
		expect((await page('', lemon)).variants).toEqual([]);
	});

	it('a bad variant keeps the form', async () => {
		const lemon = await lemonId();
		const r = await act('addVariant', { name: 'Lemon zest', unit: 'tbsp', gives: '0' }, lemon);
		expect(r.status).toBe(400);
		expect(r.data.fields.gives).toBe('Must be greater than 0');
		expect(r.data.values).toMatchObject({ name: 'Lemon zest', unit: 'tbsp', gives: '0' });
	});

	it('only edits a variant of this item', async () => {
		const lemon = await lemonId();
		await act('addVariant', { name: 'Lemon zest', unit: 'tbsp', gives: '1' }, lemon);
		const id = (await page('', lemon)).variants[0].id;
		const r = await act('archiveVariant', { variantId: id }, itemId);
		expect(r.status).toBe(400);
		expect((await page('', lemon)).variants).toHaveLength(1);
	});

	it('a yield needing re-entry is not offered again', async () => {
		const lemon = await lemonId();
		await act('addVariant', { name: 'Lemon zest', unit: 'tbsp', gives: '1' }, lemon);
		await db.run(sql`update item_variants set needs_yield = 1`);
		expect((await page('', lemon)).variants[0]).toMatchObject({ needsYield: true, givesInput: '' });
	});

	it('lists archived variants and restores one', async () => {
		const lemon = await lemonId();
		await act('addVariant', { name: 'Lemon zest', unit: 'tbsp', gives: '1' }, lemon);
		const id = (await page('', lemon)).variants[0].id;
		await act('archiveVariant', { variantId: id }, lemon);
		expect((await page('', lemon)).archivedVariants).toEqual([{ id, name: 'Lemon zest' }]);
		expect(await act('restoreVariant', { variantId: id }, lemon)).toEqual({
			action: 'restoreVariant',
			ok: true
		});
		const after = await page('', lemon);
		expect(after.variants.map((v: { id: string }) => v.id)).toEqual([id]);
		expect(after.archivedVariants).toEqual([]);
	});

	it('made items have no variants', async () => {
		const made = (
			await createItem(db, {
				name: 'Lemon curd',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		expect((await page('', made)).variants).toBeNull();
	});
});
