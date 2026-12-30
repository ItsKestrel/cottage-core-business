import { createOwner } from '../../src/lib/server/users';
import { addPackage, archiveItem, createItem, getItem } from '../../src/lib/core/inventory/items';
import {
	recordDerivedMovement,
	recordOpening,
	listMovements
} from '../../src/lib/core/inventory/ledger';
import { newScope, runInScope } from '../../src/lib/core/action-scope';
import { toBase } from '../../src/lib/units';
import { businessDate } from '../../src/lib/dates';
import { sql } from 'drizzle-orm';
import { attachBarcode } from '../../src/lib/core/inventory/barcodes';
import { addStartingLot, NO_BATCH_SIZE, openLots } from '../../src/lib/core/kitchen/lots';

let db: AppDb;
import { actions, load } from '../../src/routes/(app)/inventory/count/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { QUINN, testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;

let ownerId: string;
let flourId: string;
let sugarId: string;
const lb = (n: number) =>
	toBase(n, 'lb', { dimension: 'mass', gramsPerMl: null, gramsPerEach: null, basePerBatch: null });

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
	const mk = async (name: string, qty: number) => {
		const id = (
			await createItem(db, {
				name,
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb'
			})
		).id;
		await recordOpening(db, {
			itemId: id,
			qtyBase: lb(qty),
			unitCostCents: 0.2,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
		return id;
	};
	flourId = await mk('Flour', 10);
	sugarId = await mk('Sugar', 4);
});

const save = (values: Record<string, string>) =>
	(actions.save as unknown as Fn)(
		testEvent({
			db,
			url: 'http://localhost/inventory/count',
			user: { ...QUINN, id: ownerId },
			formData: values
		})
	);
const dough = async () =>
	(
		await createItem(db, {
			name: 'Cookie dough',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		})
	).id;
const page = (query = '') =>
	(load as unknown as Fn)(testEvent({ db, url: 'http://localhost/inventory/count' + query }));

describe('stock count action', () => {
	it('adjusts only non-blank inputs', async () => {
		const r = await save({ [`count:${flourId}`]: '8', [`count:${sugarId}`]: '', reason: '' });
		expect(r).toEqual({ adjusted: 1 });
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(8), 6);
		expect((await getItem(db, sugarId))!.onHandBase).toBeCloseTo(lb(4), 6);
		expect((await listMovements(db, flourId))[0].note).toBe('Stock count');
	});

	it('treats 0 as a real count and uses the shared reason', async () => {
		const r = await save({ [`count:${sugarId}`]: '0', reason: 'Dropped' });
		expect(r).toEqual({ adjusted: 1 });
		expect((await getItem(db, sugarId))!.onHandBase).toBeCloseTo(0, 6);
		expect((await listMovements(db, sugarId))[0].note).toBe('Dropped');
	});

	it('rejects non-numeric input and changes nothing', async () => {
		const r = await save({ [`count:${flourId}`]: '8', [`count:${sugarId}`]: 'abc' });
		expect(r.status).toBe(400);
		expect(r.data.fields[`count:${sugarId}`]).toBe('Enter a number');
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(10), 6);
		expect((await getItem(db, sugarId))!.onHandBase).toBeCloseTo(lb(4), 6);
	});

	it('ignores unknown item ids and rejects a bad date', async () => {
		expect(await save({ 'count:nope': '5' })).toEqual({ adjusted: 0 });
		const r = await save({ [`count:${flourId}`]: '8', date: '2026-02-31' });
		expect(r.status).toBe(400);
		expect(r.data.fields.occurredAt).toBeTruthy();
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(10), 6);
	});

	it('a count for a made item with open lots is refused', async () => {
		const made = await dough();
		await addStartingLot(db, {
			itemId: made,
			amountBase: 1,
			location: 'pantry',
			occurredAt: Date.now() - 86_400_000,
			costCents: null,
			userId: null
		});
		const r = await save({ [`count:${made}`]: '3', [`count:${flourId}`]: '8' });
		expect(r.status).toBe(400);
		expect(r.data.fields[`count:${made}`]).toBe('Made items are counted by lot');
		expect(await openLots(db, { itemIds: [made] })).toHaveLength(1);
		expect((await getItem(db, made))!.onHandBase).toBe(1);
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(10), 6);
	});

	it('a count for a made item with no lots adds a starting lot in the fridge', async () => {
		const made = await dough();
		const r = await save({ [`count:${made}`]: '4', [`count:${flourId}`]: '8' });
		expect(r).toEqual({ adjusted: 2 });
		const lots = await openLots(db, { itemIds: [made] });
		expect(lots).toHaveLength(1);
		expect(lots[0]).toMatchObject({ location: 'fridge', remainingBase: 4, sessionId: null });
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(8), 6);
	});

	it('a count for a made item with no batch size says so and saves nothing', async () => {
		const filling = (
			await createItem(db, {
				name: 'Pie filling',
				kind: 'made',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		const r = await save({ [`count:${filling}`]: '2000', [`count:${flourId}`]: '8' });
		expect(r.status).toBe(400);
		expect(r.data.fields[`count:${filling}`]).toBe(NO_BATCH_SIZE);
		expect(await openLots(db, { itemIds: [filling] })).toHaveLength(0);
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(10), 6);
	});

	it('a count of 0 for a made item with no lots does nothing', async () => {
		const made = await dough();
		expect(await save({ [`count:${made}`]: '0' })).toEqual({ adjusted: 0 });
		expect(await openLots(db, { itemIds: [made] })).toHaveLength(0);
	});

	it('does not adjust when the count matches', async () => {
		expect(await save({ [`count:${flourId}`]: '10' })).toEqual({ adjusted: 0 });
	});
});

describe('stock count load', () => {
	it('shows the expected quantity after a count', async () => {
		await save({ [`count:${flourId}`]: '8' });
		const d = await page();
		const flour = d.groups[0].items.find((i: { id: string }) => i.id === flourId);
		expect(flour).toMatchObject({ expected: '8', unitLabel: 'lb' });
		expect(d.groups[0].label).toBe('Ingredients');
	});

	it('the count page lists made items and leaves untracked items off', async () => {
		const made = await dough();
		const withLot = (
			await createItem(db, {
				name: 'Pie dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		await addStartingLot(db, {
			itemId: withLot,
			amountBase: 2,
			location: 'fridge',
			occurredAt: Date.now() - 86_400_000,
			costCents: null,
			userId: null
		});
		await createItem(db, {
			name: 'Tap water',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			untracked: true
		});
		const d = await page();
		const names = d.groups.flatMap((g: any) => g.items.map((i: any) => i.name));
		expect(names).not.toContain('Tap water');
		const madeGroup = d.groups.find((g: any) => g.kind === 'made');
		expect(madeGroup.label).toBe('Made in-house');
		expect(madeGroup.items.map((i: any) => [i.name, i.byLot])).toEqual([
			['Cookie dough', false],
			['Pie dough', true]
		]);
		expect(madeGroup.items.find((i: any) => i.id === made).expected).toBe('0');
		expect((await page('?kind=made')).groups.map((g: any) => g.kind)).toEqual(['made']);
	});

	it('filters by kind', async () => {
		expect((await page('?kind=packaging')).groups).toEqual([]);
		expect((await page('?kind=ingredient')).groups).toHaveLength(1);
	});
});

describe('count date', () => {
	const ymd = (ms: number, timeZone: string) => {
		const d = businessDate(new Date(ms), timeZone);
		return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
	};
	it('rejects a date after today in the business time zone', async () => {
		await db.run(sql`update settings set timezone = 'Pacific/Kiritimati'`);
		const tz = 'Pacific/Kiritimati';
		const r = await save({
			[`count:${flourId}`]: '8',
			date: ymd(Date.now() + 86_400_000, tz)
		});
		expect(r.status).toBe(400);
		expect(r.data.fields.occurredAt).toBe("Date can't be in the future");
		expect((await getItem(db, flourId))!.onHandBase).toBeCloseTo(lb(10));
		// Today there (already tomorrow in UTC for part of the day) is fine.
		expect(await save({ [`count:${flourId}`]: '8', date: ymd(Date.now(), tz) })).toEqual({
			adjusted: 1
		});
	});
});

describe('count matches the shown expected amount', () => {
	it('skips an item when the typed value equals the shown expected text', async () => {
		const id = (
			await createItem(db, {
				name: 'Cocoa',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb'
			})
		).id;
		await recordOpening(db, {
			itemId: id,
			qtyBase: lb(2.004),
			unitCostCents: 0.2,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
		const shown = (await page()).groups[0].items.find((i: any) => i.id === id).expected;
		expect(shown).toBe('2');
		expect(await save({ [`count:${id}`]: '2' })).toEqual({ adjusted: 0 });
		expect(await save({ [`count:${id}`]: '2.00' })).toEqual({ adjusted: 0 });
		expect((await getItem(db, id))!.onHandBase).toBeCloseTo(lb(2.004));
		expect(await save({ [`count:${id}`]: '1.99' })).toEqual({ adjusted: 1 });
	});
});

describe('a count performed after the fact', () => {
	const HOUR = 3_600_000;
	/** Flour: 10 lb, and 3 lb used an hour ago. The count was made three hours ago. */
	const late = async (typed: string) => {
		await recordDerivedMovement(db, {
			itemId: flourId,
			type: 'make',
			qtyBase: -lb(3),
			unitCostCents: null,
			occurredAt: Date.now() - HOUR,
			createdBy: null
		});
		const scope = newScope({ now: Date.now() - 3 * HOUR });
		return await runInScope(scope, () => save({ [`count:${flourId}`]: typed }));
	};
	const onHand = async () => (await getItem(db, flourId))!.onHandBase;

	it('"same as expected" is judged at the time counted', async () => {
		expect(await late('10')).toEqual({ adjusted: 0 });
		expect(await onHand()).toBeCloseTo(lb(7));
	});

	it('an amount that is what is left now was still a change then', async () => {
		expect(await late('7')).toEqual({ adjusted: 1 });
		expect(await onHand()).toBeCloseTo(lb(4));
	});

	it('typing back the expected amount holds against work entered late', async () => {
		expect(await save({ [`count:${flourId}`]: '10' })).toEqual({ adjusted: 0 });
		await recordOpening(db, {
			itemId: flourId,
			qtyBase: lb(5),
			unitCostCents: 0.2,
			occurredAt: Date.now() - HOUR,
			userId: null
		});
		expect(await onHand()).toBeCloseTo(lb(10));
	});
});

describe('stock count barcodes', () => {
	it('returns codes with item names, leaving out archived items', async () => {
		await attachBarcode(
			db,
			(await addPackage(db, flourId, { size: 5, unit: 'lb' })).id,
			'036000291452'
		);
		await attachBarcode(
			db,
			(await addPackage(db, sugarId, { size: 4, unit: 'lb' })).id,
			'4006381333931'
		);
		await archiveItem(db, sugarId);
		const d = await page('?kind=packaging');
		expect(d.barcodes).toEqual([{ code: '0036000291452', itemId: flourId, itemName: 'Flour' }]);
	});
});
