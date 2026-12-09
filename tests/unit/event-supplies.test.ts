import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { eventSupplies, lots, stockMovements } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { overrideAverageCost, recordOpening } from '../../src/lib/core/inventory/ledger';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { createLot, undoLotClose, writeOffLot } from '../../src/lib/core/kitchen/lots';
import { archiveEvent, createEvent } from '../../src/lib/core/events/events';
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
} from '../../src/lib/core/events/supplies';
import { updateSettings } from '../../src/lib/core/settings';
import { openTestDb } from './helpers/db';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);
const TODAY = '2026-12-08';

let db: CoreDb;
let napkins: string;
let drizzle: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	napkins = (
		await createItem(db, {
			name: 'Napkins',
			kind: 'supply',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await recordOpening(db, {
		itemId: napkins,
		qtyBase: 100,
		unitCostCents: 2,
		occurredAt: NOW - 3 * DAY,
		userId: null
	});
	drizzle = (
		await createItem(db, {
			name: 'Chocolate drizzle',
			kind: 'made',
			dimension: 'volume',
			displayUnit: 'ml',
			basePerBatch: 480
		})
	).id;
});

const event = async (date: string, name = 'Saturday Market') =>
	(await createEvent(db, { name, date })).id;
const opts = (today = TODAY, now = NOW) => ({ today, userId: null, now });
const onHand = async (id: string) => (await getItem(db, id))!.onHandBase;
const fieldsOf = async (fn: () => unknown) => {
	try {
		await fn();
	} catch (e) {
		if (e instanceof ValidationError) return e.fields;
		throw e;
	}
	throw new Error('did not throw');
};

describe('supply lines', () => {
	it("adds a line in the item's unit", async () => {
		const ev = await event('2026-12-13');
		await addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 1, unit: 'cup' }, opts());
		const row = (await db.select().from(eventSupplies).get())!;
		expect(row.qtyEachBase).toBeCloseTo(236.59, 2);
		expect(await listSupplies(db, ev)).toMatchObject([
			{ itemId: drizzle, name: 'Chocolate drizzle', amountText: '2 × 1 cup', taken: false }
		]);
		expect((await plannedSupplies(db, ev))[0].qtyBase).toBeCloseTo(473.18, 2);
	});

	it('refuses a unit of another measure', async () => {
		const ev = await event('2026-12-13');
		expect(
			await fieldsOf(
				async () =>
					await addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'g' }, opts())
			)
		).toEqual({ unit: 'Pick a count unit for Napkins' });
	});

	it('refuses a container count out of range', async () => {
		const ev = await event('2026-12-13');
		expect(
			await fieldsOf(
				async () =>
					await addSupply(
						db,
						ev,
						{ itemId: napkins, containers: 0, qtyEach: 5, unit: 'each' },
						opts()
					)
			)
		).toEqual({ containers: 'Enter 1 to 99' });
	});

	it('offers every live item to pick', async () => {
		expect((await supplyChoices(db)).map((c) => c.name)).toEqual(['Chocolate drizzle', 'Napkins']);
	});
});

describe('taking supplies', () => {
	it('mark taken takes every untaken line', async () => {
		const ev = await event('2026-12-13');
		await addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		await addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' }, opts());
		expect(await takeSupplies(db, ev, null, NOW)).toBe(2);
		expect(await onHand(napkins)).toBe(75);
		expect((await listSupplies(db, ev)).every((s) => s.taken)).toBe(true);
		expect(await plannedSupplies(db, ev)).toEqual([]);
	});

	it('a line added on the event day is taken at once', async () => {
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		expect((await listSupplies(db, ev))[0].taken).toBe(true);
		expect(await onHand(napkins)).toBe(90);
	});

	it('takeDueSupplies takes lines of events dated today or before, not archived ones', async () => {
		const due = await event('2026-12-09');
		const later = await event('2026-12-20', 'Later');
		const gone = await event('2026-12-09', 'Gone');
		for (const ev of [due, later, gone])
			await addSupply(
				db,
				ev,
				{ itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' },
				opts()
			);
		await archiveEvent(db, gone);
		expect(await takeDueSupplies(db, '2026-12-09', NOW + DAY)).toBe(1);
		expect((await listSupplies(db, due))[0].taken).toBe(true);
		expect((await listSupplies(db, later))[0].taken).toBe(false);
		expect((await listSupplies(db, gone))[0].taken).toBe(false);
	});
});

describe('what came back', () => {
	it('came back per container returns stock', async () => {
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 100, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		expect((await listSupplies(db, ev))[0].usedText).toBeNull();
		await setCameBack(db, id, [4, 1], null, NOW + 1000);
		expect(await onHand(napkins)).toBe(25);
		expect((await listSupplies(db, ev))[0]).toMatchObject({
			cameBack: [4, 1],
			usedText: 'Used 75 each'
		});
		expect(await eventSuppliesCost(db, ev)).toEqual({
			costCents: 150,
			missing: false,
			taken: true
		});
	});

	it('choosing came back again replaces the earlier choice', async () => {
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 100, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		await setCameBack(db, id, [4, 1], null, NOW + 1000);
		await setCameBack(db, id, [0, 2], null, NOW + 2000);
		expect(await onHand(napkins)).toBe(-50);
		expect((await eventSuppliesCost(db, ev)).costCents).toBe(300);
	});

	it('needs one choice per container, and a taken line', async () => {
		const ev = await event('2026-12-13');
		await addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		const msg = { cameBack: 'Choose what came back for each container' };
		expect(await fieldsOf(async () => await setCameBack(db, id, [4, 1], null, NOW))).toEqual({
			cameBack: 'Mark it taken first'
		});
		await takeSupplies(db, ev, null, NOW);
		expect(await fieldsOf(async () => await setCameBack(db, id, [4], null, NOW))).toEqual(msg);
		expect(await fieldsOf(async () => await setCameBack(db, id, [4, 5], null, NOW))).toEqual(msg);
	});
});

describe('changing taken lines', () => {
	it("a taken line can't be edited", async () => {
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		expect(
			await fieldsOf(
				async () =>
					await updateSupply(db, id, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' })
			)
		).toEqual({ supply: 'Taken supplies can only be removed' });
	});

	it('an untaken line can be edited', async () => {
		const ev = await event('2026-12-13');
		await addSupply(db, ev, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		await updateSupply(db, id, { itemId: napkins, containers: 3, qtyEach: 5, unit: 'each' });
		expect((await listSupplies(db, ev))[0].amountText).toBe('3 × 5 each');
	});

	it('removing a taken line puts its stock back', async () => {
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: napkins, containers: 2, qtyEach: 10, unit: 'each' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		await setCameBack(db, id, [2, 0], null, NOW + 1000);
		await removeSupply(db, id, NOW + 2000);
		expect(await onHand(napkins)).toBe(100);
		expect(await listSupplies(db, ev)).toEqual([]);
		expect(await eventSuppliesCost(db, ev)).toEqual({ costCents: 0, missing: false, taken: false });
	});

	it('a short made supply marks the event costs missing', async () => {
		await createLot(db, {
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
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 200, unit: 'ml' }, opts());
		expect((await listSupplies(db, ev))[0].shortText).toBe('only 240 ml was in stock');
		expect(await eventSuppliesCost(db, ev)).toEqual({ costCents: 240, missing: true, taken: true });
		expect(
			await db.select().from(eventSupplies).where(eq(eventSupplies.eventId, ev)).all()
		).toHaveLength(1);
	});
});

describe('supply costs after a re-cost', () => {
	it('what came back follows a later change to the lot cost', async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(db, {
			itemId: flour,
			qtyBase: 10000,
			unitCostCents: 1,
			occurredAt: NOW - 5 * DAY,
			userId: null
		});
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Cookies',
				yieldCount: '30',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		const stage = (await getRecipe(db, recipeId))!.stages[0];
		await saveSession(db, {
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
		const ev = await event(TODAY);
		await addSupply(
			db,
			ev,
			{ itemId: stage.outputItem!.id, containers: 1, qtyEach: 10, unit: 'each' },
			opts()
		);
		await setCameBack(db, (await listSupplies(db, ev))[0].id, [2], null, NOW + 1000);
		// 600 g at 1¢ makes 30 cookies at 20¢: 5 of 10 used is $1.00.
		expect(await eventSuppliesCost(db, ev)).toMatchObject({ costCents: 100, missing: false });

		// A back-dated cost change re-costs the cookies at 30¢: 5 used is $1.50, both the take
		// and what came back at the new cost.
		await overrideAverageCost(db, {
			itemId: flour,
			unitCostCents: 2,
			occurredAt: NOW - 4 * DAY,
			userId: null
		});
		const lotIn = (await db.select().from(stockMovements).all()).find((r) => r.type === 'lot_in')!;
		expect(lotIn.unitCostCents).toBe(30);
		expect(await eventSuppliesCost(db, ev)).toMatchObject({ costCents: 150, missing: false });
	});
});

describe('a lot tossed after the take', () => {
	const setUp = async () => {
		const lot = await createLot(db, {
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
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: drizzle, containers: 1, qtyEach: 100, unit: 'ml' }, opts());
		await writeOffLot(db, lot, {
			kind: 'tossed',
			reason: 'Spoiled',
			occurredAt: NOW,
			userId: null
		});
		const id = (await listSupplies(db, ev))[0].id;
		await setCameBack(db, id, [2], null, NOW + 1000);
		const row = async () => (await db.select().from(lots).where(eq(lots.id, lot)).get())!;
		expect(await row()).toMatchObject({ status: 'open', remainingBase: 50 });
		return { lot, id, row };
	};

	it('changing came back to None puts it back to written off', async () => {
		const { lot, id, row } = await setUp();
		await setCameBack(db, id, [0], null, NOW + 2000);
		expect(await row()).toMatchObject({ status: 'written_off', remainingBase: 0 });
		await undoLotClose(db, lot, 'Mis-tap', NOW + 3000);
	});

	it('a reopened lot emptied by another use opens again when that use is undone', async () => {
		const { row } = await setUp();
		const b = await event(TODAY, 'Second market');
		await addSupply(db, b, { itemId: drizzle, containers: 1, qtyEach: 50, unit: 'ml' }, opts());
		expect((await row()).remainingBase).toBe(0);
		await removeSupply(db, (await listSupplies(db, b))[0].id, NOW + 2000);
		expect(await row()).toMatchObject({ status: 'open', remainingBase: 50 });
	});

	it('removing the supply puts back what it took, so the lot stays open', async () => {
		const { id, row } = await setUp();
		await removeSupply(db, id, NOW + 2000);
		// The toss wrote off the 140 left then; the 100 taken was never used after all.
		expect(await row()).toMatchObject({ status: 'open', remainingBase: 100 });
	});
});

describe('came back on a short take, and the automatic take', () => {
	it('what came back is scaled to what a short take took', async () => {
		await createLot(db, {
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
		const ev = await event(TODAY);
		await addSupply(db, ev, { itemId: drizzle, containers: 2, qtyEach: 300, unit: 'ml' }, opts());
		const id = (await listSupplies(db, ev))[0].id;
		await setCameBack(db, id, [3, 3], null, NOW + 1000);
		expect((await listSupplies(db, ev))[0].usedText).toBe('Used 120 ml');
		expect(await onHand(drizzle)).toBe(360);
		await setCameBack(db, id, [4, 4], null, NOW + 2000);
		expect(await onHand(drizzle)).toBe(480);
	});

	it('one event that fails to take does not stop the others', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const a = await event('2026-12-09', 'Broken');
		const b = await event('2026-12-10', 'Fine');
		await addSupply(db, a, { itemId: napkins, containers: 1, qtyEach: 5, unit: 'each' }, opts());
		await addSupply(db, b, { itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' }, opts());
		await db
			.update(eventSupplies)
			.set({ qtyEachBase: 0 })
			.where(eq(eventSupplies.eventId, a))
			.run();
		expect(await takeDueSupplies(db, '2026-12-10', NOW)).toBe(1);
		expect(await onHand(napkins)).toBe(90);
		expect((await listSupplies(db, a))[0].taken).toBe(false);
		expect(spy).toHaveBeenCalled();
		spy.mockRestore();
	});
});
