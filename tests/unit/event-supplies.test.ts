import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { eventSupplies, lots, stockMovements } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { overrideAverageCost, recordOpening } from '../../src/lib/server/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { createLot, undoLotClose, writeOffLot } from '../../src/lib/server/kitchen/lots';
import { archiveEvent, createEvent } from '../../src/lib/server/events/events';
import {
	addSupply,
	eventSuppliesCost,
	listSupplies,
	plannedSupplies,
	removeSupply,
	setCameBack,
	supplyChoices,
	takeDueSupplies,
	takeSupplies,
	updateSupply
} from '../../src/lib/server/events/supplies';
import { updateSettings } from '../../src/lib/server/settings';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);
const TODAY = '2026-12-08';

let db: AppDb;
let napkins: string;
let drizzle: string;

beforeEach(() => {
	db = openDb(':memory:');
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	napkins = createItem(db, {
		name: 'Napkins',
		kind: 'supply',
		dimension: 'count',
		displayUnit: 'each'
	}).id;
	recordOpening(db, {
		itemId: napkins,
		qtyBase: 100,
		unitCostCents: 2,
		occurredAt: NOW - 3 * DAY,
		userId: null
	});
	drizzle = createItem(db, {
		name: 'Chocolate drizzle',
		kind: 'made',
		dimension: 'volume',
		displayUnit: 'ml',
		basePerBatch: 480
	}).id;
});

const event = (date: string, name = 'Saturday Market') => createEvent(db, { name, date }).id;
const opts = (today = TODAY, now = NOW) => ({ today, userId: null, now });
const onHand = (id: string) => getItem(db, id)!.onHandBase;
const fieldsOf = (fn: () => void) => {
	try {
		fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('did not throw');
};

describe('supply lines', () => {
	it("adds a line in the item's unit", () => {
		const ev = event('2026-12-13');
		addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 1, unit: 'cup' }, opts());
		const row = db.select().from(eventSupplies).get()!;
		expect(row.qtyEachBase).toBeCloseTo(236.59, 2);
		expect(listSupplies(db, ev)).toMatchObject([
			{ itemId: drizzle, name: 'Chocolate drizzle', amountText: '2 × 1 cup', taken: false }
		]);
		expect(plannedSupplies(db, ev)[0].qtyBase).toBeCloseTo(473.18, 2);
	});

	it('refuses a unit of another measure', () => {
		const ev = event('2026-12-13');
		expect(
			fieldsOf(() =>
				addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'g' }, opts())
			)
		).toEqual({ unit: 'Pick a count unit for Napkins' });
	});

	it('refuses a container count out of range', () => {
		const ev = event('2026-12-13');
		expect(
			fieldsOf(() =>
				addSupply(db, ev, { itemId: napkins, containers: 0, qtyEach: 5, unit: 'each' }, opts())
			)
		).toEqual({ containers: 'Enter 1 to 99' });
	});

	it('offers every live item to pick', () => {
		expect(supplyChoices(db).map((c) => c.name)).toEqual(['Chocolate drizzle', 'Napkins']);
	});
});

describe('taking supplies', () => {
	it('mark taken takes every untaken line', () => {
		const ev = event('2026-12-13');
		addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' }, opts());
		expect(takeSupplies(db, ev, null, NOW)).toBe(2);
		expect(onHand(napkins)).toBe(75);
		expect(listSupplies(db, ev).every((s) => s.taken)).toBe(true);
		expect(plannedSupplies(db, ev)).toEqual([]);
	});

	it('a line added on the event day is taken at once', () => {
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		expect(listSupplies(db, ev)[0].taken).toBe(true);
		expect(onHand(napkins)).toBe(90);
	});

	it('takeDueSupplies takes lines of events dated today or before, not archived ones', () => {
		const due = event('2026-12-09');
		const later = event('2026-12-20', 'Later');
		const gone = event('2026-12-09', 'Gone');
		for (const ev of [due, later, gone])
			addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		archiveEvent(db, gone);
		expect(takeDueSupplies(db, '2026-12-09', NOW + DAY)).toBe(1);
		expect(listSupplies(db, due)[0].taken).toBe(true);
		expect(listSupplies(db, later)[0].taken).toBe(false);
		expect(listSupplies(db, gone)[0].taken).toBe(false);
	});
});

describe('what came back', () => {
	it('came back per container returns stock', () => {
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 100, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		expect(listSupplies(db, ev)[0].usedText).toBeNull();
		setCameBack(db, id, [4, 1], null, NOW + 1000);
		expect(onHand(napkins)).toBe(25);
		expect(listSupplies(db, ev)[0]).toMatchObject({ cameBack: [4, 1], usedText: 'Used 75 each' });
		expect(eventSuppliesCost(db, ev)).toEqual({ costCents: 150, missing: false, taken: true });
	});

	it('choosing came back again replaces the earlier choice', () => {
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 100, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		setCameBack(db, id, [4, 1], null, NOW + 1000);
		setCameBack(db, id, [0, 2], null, NOW + 2000);
		expect(onHand(napkins)).toBe(-50);
		expect(eventSuppliesCost(db, ev).costCents).toBe(300);
	});

	it('needs one choice per container, and a taken line', () => {
		const ev = event('2026-12-13');
		addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		const msg = { cameBack: 'Choose what came back for each container' };
		expect(fieldsOf(() => setCameBack(db, id, [4, 1], null, NOW))).toEqual({
			cameBack: 'Mark it taken first'
		});
		takeSupplies(db, ev, null, NOW);
		expect(fieldsOf(() => setCameBack(db, id, [4], null, NOW))).toEqual(msg);
		expect(fieldsOf(() => setCameBack(db, id, [4, 5], null, NOW))).toEqual(msg);
	});
});

describe('changing taken lines', () => {
	it("a taken line can't be edited", () => {
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		expect(
			fieldsOf(() =>
				updateSupply(db, id, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' })
			)
		).toEqual({ supply: 'Taken supplies can only be removed' });
	});

	it('an untaken line can be edited', () => {
		const ev = event('2026-12-13');
		addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		updateSupply(db, id, { itemId: napkins, containers: 3, qtyEach: 5, unit: 'each' });
		expect(listSupplies(db, ev)[0].amountText).toBe('3 × 5 each');
	});

	it('removing a taken line puts its stock back', () => {
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		const id = listSupplies(db, ev)[0].id;
		setCameBack(db, id, [2, 0], null, NOW + 1000);
		removeSupply(db, id, NOW + 2000);
		expect(onHand(napkins)).toBe(100);
		expect(listSupplies(db, ev)).toEqual([]);
		expect(eventSuppliesCost(db, ev)).toEqual({ costCents: 0, missing: false, taken: false });
	});

	it('a short made supply marks the event costs missing', () => {
		createLot(db, {
			itemId: drizzle,
			sessionId: null,
			madeBase: 240,
			basePerBatch: 480,
			unitLabel: 'ml',
			unitCostCents: 1,
			location: 'fridge',
			kit: false,
			occurredAt: NOW - DAY,
			userId: null
		});
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 200, unit: 'ml' }, opts());
		expect(listSupplies(db, ev)[0].shortText).toBe('only 240 ml was in stock');
		expect(eventSuppliesCost(db, ev)).toEqual({ costCents: 240, missing: true, taken: true });
		expect(db.select().from(eventSupplies).where(eq(eventSupplies.eventId, ev)).all()).toHaveLength(
			1
		);
	});
});

describe('supply costs after a re-cost', () => {
	it('what came back follows a later change to the lot cost', () => {
		const flour = createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(db, {
			itemId: flour,
			qtyBase: 10000,
			unitCostCents: 1,
			occurredAt: NOW - 5 * DAY,
			userId: null
		});
		const recipeId = saveRecipe(
			db,
			recipeDraft({
				name: 'Cookies',
				yieldCount: '30',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		const stage = getRecipe(db, recipeId)!.stages[0];
		saveSession(db, {
			recipeId,
			from: { kind: 'scratch', batches: 1 },
			stopStageId: stage.id,
			count: 30,
			location: 'pantry',
			links: {},
			occurredAt: NOW - DAY,
			userId: null,
			orderId: null
		} as SaveInput);
		const ev = event(TODAY);
		addSupply(
			db,
			ev,
			{ itemId: stage.outputItem!.id, containers: 1, qtyEach: 10, unit: 'each' },
			opts()
		);
		setCameBack(db, listSupplies(db, ev)[0].id, [2], null, NOW + 1000);
		// 600 g at 1¢ makes 30 cookies at 20¢: 5 of 10 used is $1.00.
		expect(eventSuppliesCost(db, ev)).toMatchObject({ costCents: 100, missing: false });

		// A back-dated cost change re-costs the cookies at 30¢: 5 used is $1.50, both the take
		// and what came back at the new cost.
		overrideAverageCost(db, {
			itemId: flour,
			unitCostCents: 2,
			occurredAt: NOW - 4 * DAY,
			userId: null
		});
		const lotIn = db
			.select()
			.from(stockMovements)
			.all()
			.find((r) => r.type === 'lot_in')!;
		expect(lotIn.unitCostCents).toBe(30);
		expect(eventSuppliesCost(db, ev)).toMatchObject({ costCents: 150, missing: false });
	});
});

describe('a lot tossed after the take', () => {
	const setUp = () => {
		const lot = createLot(db, {
			itemId: drizzle,
			sessionId: null,
			madeBase: 240,
			basePerBatch: 480,
			unitLabel: 'ml',
			unitCostCents: 1,
			location: 'fridge',
			kit: false,
			occurredAt: NOW - DAY,
			userId: null
		});
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: drizzle, containers: 1, qtyEach: 100, unit: 'ml' }, opts());
		writeOffLot(db, lot, { kind: 'tossed', reason: 'Spoiled', occurredAt: NOW, userId: null });
		const id = listSupplies(db, ev)[0].id;
		setCameBack(db, id, [2], null, NOW + 1000);
		const row = () => db.select().from(lots).where(eq(lots.id, lot)).get()!;
		expect(row()).toMatchObject({ status: 'open', remainingBase: 50 });
		return { lot, id, row };
	};

	it('changing came back to None puts it back to written off', () => {
		const { lot, id, row } = setUp();
		setCameBack(db, id, [0], null, NOW + 2000);
		expect(row()).toMatchObject({ status: 'written_off', remainingBase: 0 });
		expect(() => undoLotClose(db, lot, 'Mis-tap', NOW + 3000)).not.toThrow();
	});

	it('a reopened lot emptied by another use opens again when that use is undone', () => {
		const { row } = setUp();
		const b = event(TODAY, 'Second market');
		addSupply(db, b, { itemId: drizzle, containers: 1, qtyEach: 50, unit: 'ml' }, opts());
		expect(row().remainingBase).toBe(0);
		removeSupply(db, listSupplies(db, b)[0].id, NOW + 2000);
		expect(row()).toMatchObject({ status: 'open', remainingBase: 50 });
	});

	it('removing the supply puts back what it took, so the lot stays open', () => {
		const { id, row } = setUp();
		removeSupply(db, id, NOW + 2000);
		// The toss wrote off the 140 left then; the 100 taken was never used after all.
		expect(row()).toMatchObject({ status: 'open', remainingBase: 100 });
	});
});

describe('came back on a short take, and the automatic take', () => {
	it('what came back is scaled to what a short take took', () => {
		createLot(db, {
			itemId: drizzle,
			sessionId: null,
			madeBase: 480,
			basePerBatch: 480,
			unitLabel: 'ml',
			unitCostCents: 1,
			location: 'fridge',
			kit: false,
			occurredAt: NOW - DAY,
			userId: null
		});
		const ev = event(TODAY);
		addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 300, unit: 'ml' }, opts());
		const id = listSupplies(db, ev)[0].id;
		setCameBack(db, id, [3, 3], null, NOW + 1000);
		expect(listSupplies(db, ev)[0].usedText).toBe('Used 120 ml');
		expect(onHand(drizzle)).toBe(360);
		setCameBack(db, id, [4, 4], null, NOW + 2000);
		expect(onHand(drizzle)).toBe(480);
	});

	it('one event that fails to take does not stop the others', () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const a = event('2026-12-09', 'Broken');
		const b = event('2026-12-10', 'Fine');
		addSupply(db, a, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' }, opts());
		addSupply(db, b, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		db.update(eventSupplies).set({ qtyEachBase: 0 }).where(eq(eventSupplies.eventId, a)).run();
		expect(takeDueSupplies(db, '2026-12-10', NOW)).toBe(1);
		expect(onHand(napkins)).toBe(90);
		expect(listSupplies(db, a)[0].taken).toBe(false);
		expect(spy).toHaveBeenCalled();
		spy.mockRestore();
	});
});
