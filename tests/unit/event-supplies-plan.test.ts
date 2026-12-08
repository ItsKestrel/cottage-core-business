import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { createLot } from '../../src/lib/server/kitchen/lots';
import { createEvent } from '../../src/lib/server/events/events';
import { eventPlan } from '../../src/lib/server/events/plan';
import { addSupply, takeSupplies } from '../../src/lib/server/events/supplies';
import { plannedShortfalls } from '../../src/lib/server/inventory/shopping';
import { planUpcoming } from '../../src/lib/server/events/needs';
import { makeFor } from '../../src/lib/server/kitchen/make-for';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { updateSettings } from '../../src/lib/server/settings';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);
const TODAY = '2026-12-08';

let db: AppDb;
let napkins: string;
let cocoa: string;
let drizzle: string;
let recipeId: string;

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
		qtyBase: 50,
		unitCostCents: 2,
		occurredAt: NOW - 3 * DAY,
		userId: null
	});
	cocoa = createItem(db, {
		name: 'Cocoa',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	// One batch of drizzle: 480 ml from 100 g of cocoa.
	recipeId = saveRecipe(
		db,
		recipeDraft({
			name: 'Chocolate drizzle',
			yieldCount: '1',
			stages: [
				stageDraft({
					unit: 'volume',
					amountPerBatch: '480',
					amountUnit: 'ml',
					outputName: 'Chocolate drizzle'
				})
			],
			lines: [ingDraft(cocoa, { amount: '100' })]
		})
	);
	drizzle = getRecipe(db, recipeId)!.stages[0].outputItem!.id;
});

const event = (date: string, name = 'Saturday Market') => createEvent(db, { name, date }).id;
const plan = (
	eventId: string,
	itemId: string,
	containers: number,
	qtyEach: number,
	unit: 'each' | 'ml'
) =>
	addSupply(
		db,
		eventId,
		{ itemId, containers, qtyEach, unit },
		{ today: TODAY, userId: null, now: NOW }
	);
const drizzleLot = (ml: number) =>
	createLot(db, {
		itemId: drizzle,
		sessionId: null,
		madeBase: ml,
		basePerBatch: 480,
		unitLabel: 'ml',
		unitCostCents: 1,
		location: 'fridge',
		kit: false,
		occurredAt: NOW - DAY,
		userId: null
	});

describe('planned supplies', () => {
	it('planned supplies are on the shopping list', () => {
		const ev = event('2026-12-13');
		plan(ev, napkins, 2, 100, 'each');
		const line = plannedShortfalls(db, TODAY).find((l) => l.itemId === napkins)!;
		expect(line.shortBase).toBe(150);
		expect(line.events).toEqual(['Saturday Market Sun Dec 13']);
	});

	it('taken supplies are not planned', () => {
		const ev = event('2026-12-13');
		plan(ev, napkins, 2, 100, 'each');
		takeSupplies(db, ev, null, NOW);
		expect(plannedShortfalls(db, TODAY).find((l) => l.itemId === napkins)).toBeUndefined();
		expect(eventPlan(db, ev).plannedSupplies).toEqual([]);
	});

	it('a short made supply shows on What to make', () => {
		const ev = event('2026-12-13');
		plan(ev, drizzle, 2, 200, 'ml');
		const p = eventPlan(db, ev);
		expect(p.suppliesToMake).toHaveLength(1);
		expect(p.suppliesToMake[0]).toMatchObject({
			itemId: drizzle,
			name: 'Chocolate drizzle',
			shortBase: 400,
			text: '400 ml short · make 1 batch',
			make: { recipeId, recipeName: 'Chocolate drizzle', batches: 1 }
		});
		expect(p.suppliesToMake[0].make!.href).toContain(
			`/make/${recipeId}/session?from=scratch&batches=1`
		);
	});

	it('a made supply covered by stock is not on What to make', () => {
		drizzleLot(480);
		const ev = event('2026-12-13');
		plan(ev, drizzle, 2, 200, 'ml');
		expect(eventPlan(db, ev).suppliesToMake).toEqual([]);
	});

	it("a short made supply's ingredients are on the shopping list, not the made item", () => {
		const ev = event('2026-12-13');
		plan(ev, drizzle, 2, 200, 'ml');
		const lines = plannedShortfalls(db, TODAY);
		expect(lines.find((l) => l.itemId === drizzle)).toBeUndefined();
		expect(lines.find((l) => l.itemId === cocoa)).toMatchObject({
			shortBase: 100,
			events: ['Saturday Market Sun Dec 13']
		});
	});

	it('a later event sees what an earlier one takes', () => {
		drizzleLot(300);
		const a = event('2026-12-10', 'Early');
		const b = event('2026-12-12', 'Late');
		plan(a, drizzle, 1, 240, 'ml');
		plan(b, drizzle, 1, 240, 'ml');
		expect(eventPlan(db, a).suppliesToMake).toEqual([]);
		expect(
			eventPlan(db, b, { suppliesTaken: new Map([[drizzle, 240]]) }).suppliesToMake[0].shortBase
		).toBe(180);
		expect(plannedShortfalls(db, TODAY).find((l) => l.itemId === cocoa)?.shortBase).toBe(100);
	});
});

describe('made items within made items on the shopping list', () => {
	it("a made item's need that grows after it was worked out still reaches the list", () => {
		drizzleLot(600);
		// Drizzle cups: 10 a batch, from 480 ml of drizzle. Working out the cups' batch makes its
		// drizzle too, so the list gets the cocoa without the drizzle coming back to be worked out.
		const cupsRecipe = saveRecipe(
			db,
			recipeDraft({
				name: 'Drizzle cups',
				yieldCount: '10',
				stages: [stageDraft({ unit: 'count', countLabel: 'cup', outputName: 'Drizzle cup' })],
				lines: [ingDraft(drizzle, { amount: '480', unit: 'ml' })]
			})
		);
		const cups = getRecipe(db, cupsRecipe)!.stages[0].outputItem!.id;
		const ev = event('2026-12-13');
		plan(ev, drizzle, 1, 240, 'ml'); // covered by the 600 on hand on its own
		plan(ev, cups, 1, 10, 'each'); // 480 ml more drizzle: 720 needed, 120 short, 1 batch
		expect(plannedShortfalls(db, TODAY).find((l) => l.itemId === cocoa)?.shortBase).toBe(100);
	});

	it("a recipe can't use its own output, so working out made items always ends", () => {
		expect(() =>
			saveRecipe(
				db,
				recipeDraft({
					name: 'Chocolate drizzle',
					yieldCount: '1',
					stages: [
						stageDraft({
							unit: 'volume',
							amountPerBatch: '480',
							amountUnit: 'ml',
							outputName: 'Chocolate drizzle'
						})
					],
					lines: [
						ingDraft(cocoa, { amount: '100' }),
						ingDraft(drizzle, { amount: '10', unit: 'ml' })
					]
				}),
				recipeId
			)
		).toThrow(ValidationError);
	});
});

describe('planUpcoming', () => {
	it('plans each event against what earlier ones take', () => {
		drizzleLot(300);
		const a = event('2026-12-10', 'Early');
		const b = event('2026-12-12', 'Late');
		plan(a, drizzle, 1, 240, 'ml');
		plan(b, drizzle, 1, 240, 'ml');
		const plans = planUpcoming(db, TODAY);
		expect(plans.map((p) => p.event.id)).toEqual([a, b]);
		expect(plans[0].plan.suppliesToMake).toEqual([]);
		expect(plans[1].plan.suppliesToMake[0].shortBase).toBe(180);
		expect(planUpcoming(db, TODAY, { until: a }).map((p) => p.event.id)).toEqual([a]);
	});

	it('two events on one day plan in start-time order', () => {
		drizzleLot(300);
		const late = createEvent(db, { name: 'Evening', date: '2026-12-10', startTime: '18:00' }).id;
		const early = createEvent(db, { name: 'Morning', date: '2026-12-10', startTime: '09:00' }).id;
		plan(late, drizzle, 1, 240, 'ml');
		plan(early, drizzle, 1, 240, 'ml');
		const plans = planUpcoming(db, TODAY);
		expect(plans.map((p) => p.event.id)).toEqual([early, late]);
		expect(plans[1].plan.suppliesToMake[0].shortBase).toBe(180);
	});
});

describe('makeFor', () => {
	it('works out the batches and their ingredients', () => {
		const m = makeFor(db, drizzle, 500)!;
		expect(m).toMatchObject({ recipeId, recipeName: 'Chocolate drizzle', batches: 2 });
		expect(m.needs.get(cocoa)).toBe(200);
	});

	it('is null for a made item no recipe makes', () => {
		const loose = createItem(db, {
			name: 'Loose drizzle',
			kind: 'made',
			dimension: 'volume',
			displayUnit: 'ml'
		}).id;
		expect(makeFor(db, loose, 100)).toBeNull();
	});
});
