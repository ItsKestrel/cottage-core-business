import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	lots,
	makeSessionLines,
	recipeLines,
	makeSessions,
	stockMovements
} from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { recordOpening } from '../../src/lib/server/inventory/ledger';
import { getRecipe, saveRecipe, toDraft } from '../../src/lib/server/recipes/recipes';
import {
	countLot,
	getLot,
	returnKitLot,
	undoLotClose,
	writeOffLot
} from '../../src/lib/server/kitchen/lots';
import {
	getSession,
	listSessions,
	planSession,
	saveSession,
	startingPoints,
	voidSession,
	type SaveInput
} from '../../src/lib/server/kitchen/make';
import { makeStage, type MakeStage } from '../../src/lib/server/kitchen/make-view';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);

let db: AppDb;
let flour: string;
let sugar: string;
let butter: string;
let chips: string;
let salt: string;

const mass = { kind: 'ingredient' as const, dimension: 'mass' as const, displayUnit: 'g' as const };

function ingredient(name: string, cents: number): string {
	const id = createItem(db, { name, ...mass }).id;
	recordOpening(db, {
		itemId: id,
		qtyBase: 10000,
		unitCostCents: cents,
		occurredAt: T0 - DAY,
		userId: null
	});
	return id;
}

beforeEach(() => {
	db = openDb(':memory:');
	flour = ingredient('Flour', 1);
	sugar = ingredient('Sugar', 2);
	butter = ingredient('Butter', 3);
	chips = ingredient('Chocolate chips', 4);
	salt = ingredient('Flaky salt', 1);
});

const stagesOf = (id: string) => getRecipe(db, id)!.stages;
const stageId = (id: string, name: string) => stagesOf(id).find((s) => s.name === name)!.id;
const outputOf = (id: string, name: string) =>
	stagesOf(id).find((s) => s.name === name)!.outputItem!.id;
const onHand = (id: string) => getItem(db, id)!.onHandBase;

/** Prep kit (batches) -> Bulk dough (batches) -> Dough balls (48 per batch) -> Bake (Finished). */
function chocolateChip(): string {
	return saveRecipe(
		db,
		recipeDraft({
			name: 'Chocolate chip',
			yieldCount: '48',
			stages: [
				stageDraft({ key: 'prep', name: 'Prep', kit: true, unit: 'batch' }),
				stageDraft({ key: 'bulk', name: 'Bulk dough', unit: 'batch' }),
				stageDraft({ key: 'balls', name: 'Dough balls', unit: 'count', countLabel: 'dough ball' }),
				stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
			],
			containers: [{ key: 'c1', name: 'Dry mix', stage: 'prep' }],
			lines: [
				ingDraft(flour, { amount: '500', container: 'c1', stage: 'prep' }),
				ingDraft(sugar, { amount: '200', container: 'c1', stage: 'prep' }),
				ingDraft(butter, { amount: '250', stage: 'bulk' }),
				ingDraft(chips, { amount: '300', stage: 'bulk' }),
				ingDraft(salt, { amount: '5', stage: 'balls' }),
				{
					key: 'x1',
					kind: 'extra',
					description: 'Oven gas',
					cost: '0.40',
					per: 'batch',
					stage: 'bake'
				},
				{ key: 'x2', kind: 'extra', description: 'Bag', cost: '0.01', per: 'item', stage: 'bake' }
			]
		})
	);
}

function sugarCookieDough(): string {
	return saveRecipe(
		db,
		recipeDraft({
			name: 'Sugar cookie dough',
			stages: [
				stageDraft({ key: 'prep', name: 'Prep', stores: false }),
				stageDraft({ key: 'mix', name: 'Mix dough', unit: 'batch' })
			],
			lines: [
				ingDraft(flour, { amount: '500', stage: 'prep' }),
				ingDraft(sugar, { amount: '200', stage: 'mix' })
			]
		})
	);
}

function royalIcing(): string {
	return saveRecipe(
		db,
		recipeDraft({
			name: 'Royal icing',
			stages: [stageDraft({ unit: 'mass', amountPerBatch: '600', amountUnit: 'g' })],
			lines: [ingDraft(sugar, { amount: '300' })]
		})
	);
}

/** Cutouts: 1 batch of Sugar cookie dough in Roll & cut, 200 g Royal icing in Decorate. */
function cutouts() {
	const dough = sugarCookieDough();
	const icing = royalIcing();
	const id = saveRecipe(
		db,
		recipeDraft({
			name: 'Cutouts',
			yieldCount: '24',
			stages: [
				stageDraft({ key: 'roll', name: 'Roll & cut', unit: 'count', countLabel: 'cookie' }),
				stageDraft({ key: 'dec', name: 'Decorate', unit: 'count', countLabel: 'cookie' })
			],
			lines: [
				ingDraft(outputOf(dough, 'Mix dough'), { amount: '1', unit: 'batch', stage: 'roll' }),
				ingDraft(flour, { amount: '20', stage: 'roll' }),
				ingDraft(outputOf(icing, 'Make'), { amount: '200', unit: 'g', stage: 'dec' })
			]
		})
	);
	return { id, dough, icing };
}

/** The recipe line id of a linked ingredient (the plan's lineKey). */
function linkKey(recipeId: string, itemName: string): string {
	const plan = planSession(db, { recipeId, from: { kind: 'scratch', batches: 1 } });
	const choice = plan.linkChoices.find((c) => c.itemName === itemName);
	if (!choice) throw new Error(`no link choice for ${itemName}`);
	return choice.lineKey;
}

function save(over: Partial<SaveInput> & Pick<SaveInput, 'recipeId' | 'stopStageId'>) {
	return saveSession(db, {
		from: { kind: 'scratch', batches: 1 },
		count: 1,
		location: 'fridge',
		links: {},
		occurredAt: T0,
		userId: null,
		...over
	} as SaveInput);
}

const lotRows = (ids: string[]) =>
	ids.map((id) => db.select().from(lots).where(eq(lots.id, id)).get()!);

const sessionMakeItems = (sessionId: string) =>
	db
		.select({ itemId: stockMovements.itemId })
		.from(stockMovements)
		.innerJoin(makeSessionLines, eq(makeSessionLines.id, stockMovements.makeLineId))
		.where(and(eq(makeSessionLines.sessionId, sessionId), eq(stockMovements.type, 'make')))
		.all()
		.map((r) => r.itemId);

function message(fn: () => unknown): string {
	try {
		fn();
	} catch (e) {
		if (e instanceof ValidationError) return Object.values(e.fields)[0] ?? e.message;
		throw e;
	}
	throw new Error('expected a ValidationError');
}

describe('planSession', () => {
	it('marks the kit stage for the session view', () => {
		const recipeId = chocolateChip();
		const plan = planSession(db, { recipeId, from: { kind: 'scratch', batches: 3 } });
		const all: MakeStage[] = [];
		const walk = (list: MakeStage[]) => {
			for (const s of list) {
				all.push(s);
				for (const l of s.links) walk(l.stages);
			}
		};
		walk(plan.blocks.map(makeStage));
		expect(all.find((s) => s.name === 'Prep')?.kit).toBe(true);
		expect(all.find((s) => s.name === 'Bulk dough')?.kit).toBe(false);
	});

	it('expects yield x batches for a fractional scratch session', () => {
		const id = chocolateChip();
		const plan = planSession(db, { recipeId: id, from: { kind: 'scratch', batches: 1.5 } });
		expect(plan.batches).toBe(1.5);
		expect(plan.blocks.every((b) => !b.done)).toBe(true);
		const balls = plan.stops.find((s) => s.stageId === stageId(id, 'Dough balls'))!;
		expect(balls).toMatchObject({
			label: 'Stop here - store Chocolate chip - Dough balls',
			outputName: 'Chocolate chip - Dough balls',
			unitLabel: 'dough ball',
			expectedBase: 72
		});
		expect(plan.stops.map((s) => s.label)).toEqual([
			'Stop here - store Chocolate chip - Prep',
			'Stop here - store Chocolate chip - Bulk dough',
			'Stop here - store Chocolate chip - Dough balls',
			'Finish - store Chocolate chip'
		]);
	});

	it('marks stages up to the start as done and offers stops after it', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		const plan = planSession(db, {
			recipeId: id,
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Bulk dough'),
				lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
			}
		});
		expect(plan.blocks.map((b) => [b.name, b.done])).toEqual([
			['Prep', true],
			['Bulk dough', true],
			['Dough balls', false],
			['Bake', false]
		]);
		expect(plan.stops.map((s) => s.stageId)).toEqual([
			stageId(id, 'Dough balls'),
			stageId(id, 'Bake')
		]);
	});

	it('carries the actual count forward', () => {
		const id = chocolateChip();
		const balls = save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), count: 46 });
		expect(lotRows(balls.lotIds)[0]).toMatchObject({ madeBase: 46, basePerBatch: 48 });
		const plan = planSession(db, {
			recipeId: id,
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Dough balls'),
				lots: [{ lotId: balls.lotIds[0], qtyBase: 46 }]
			}
		});
		const finish = plan.stops.at(-1)!;
		expect(finish.label).toBe('Finish - store Chocolate chip');
		expect(finish.expectedBase).toBeCloseTo(46, 9);
	});

	it("scales from the lot's own factor after the recipe changed", () => {
		const id = chocolateChip();
		const balls = save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), count: 48 });
		const draft = toDraft(getRecipe(db, id)!);
		saveRecipe(db, { ...draft, yieldCount: '40' }, id);
		const plan = planSession(db, {
			recipeId: id,
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Dough balls'),
				lots: [{ lotId: balls.lotIds[0], qtyBase: 24 }]
			}
		});
		expect(plan.batches).toBeCloseTo(0.5, 9);
	});

	it('combines two lots of the same stage', () => {
		const id = chocolateChip();
		const bulk = stageId(id, 'Bulk dough');
		const half = save({
			recipeId: id,
			stopStageId: bulk,
			from: { kind: 'scratch', batches: 0.5 },
			count: 0.5
		});
		const one = save({ recipeId: id, stopStageId: bulk });
		const plan = planSession(db, {
			recipeId: id,
			from: {
				kind: 'lots',
				stageId: bulk,
				lots: [
					{ lotId: half.lotIds[0], qtyBase: 0.5 },
					{ lotId: one.lotIds[0], qtyBase: 1 }
				]
			}
		});
		expect(plan.batches).toBeCloseTo(1.5, 9);
	});

	it('refuses lots that are not of the start stage', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		expect(
			message(() =>
				planSession(db, {
					recipeId: id,
					from: {
						kind: 'lots',
						stageId: stageId(id, 'Dough balls'),
						lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
					}
				})
			)
		).toBe('Pick lots from this stage');
	});

	it('offers a choice for a later-stage link but not for a first-stage chain', () => {
		const { id } = cutouts();
		const plan = planSession(db, { recipeId: id, from: { kind: 'scratch', batches: 2 } });
		expect(plan.linkChoices.map((c) => [c.itemName, c.neededBase])).toEqual([['Royal icing', 400]]);
		// The dough chain is stoppable, before Cutouts' own stages.
		expect(plan.stops.map((s) => s.label)).toEqual([
			'Stop here - store Sugar cookie dough',
			'Stop here - store Cutouts - Roll & cut',
			'Finish - store Cutouts'
		]);
		expect(JSON.stringify(plan)).not.toMatch(/cents|cost|price/i);
	});
});

describe('saveSession', () => {
	it('splits separate kit sets into whole batches plus the remainder', () => {
		const id = chocolateChip();
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Prep'),
			from: { kind: 'scratch', batches: 2.5 },
			count: 2.5,
			location: 'pantry',
			separateKits: true
		});
		const made = lotRows(r.lotIds);
		expect(made.map((l) => l.madeBase)).toEqual([1, 1, 0.5]);
		expect(made.every((l) => l.kit && l.location === 'pantry')).toBe(true);
		// One combined set otherwise.
		const one = save({
			recipeId: id,
			stopStageId: stageId(id, 'Prep'),
			from: { kind: 'scratch', batches: 2.5 },
			count: 2.5
		});
		expect(lotRows(one.lotIds).map((l) => l.madeBase)).toEqual([2.5]);
	});

	it('returns one separate kit set without returning the others', () => {
		const id = chocolateChip();
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Prep'),
			from: { kind: 'scratch', batches: 2 },
			count: 2,
			separateKits: true
		});
		expect(onHand(flour)).toBe(9000);
		returnKitLot(db, r.lotIds[0], { occurredAt: T0 + 1000, userId: null });
		expect(onHand(flour)).toBe(9500);
	});

	it('continuing from bulk dough deducts only later stages', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		expect(new Set(sessionMakeItems(bulk.sessionId))).toEqual(
			new Set([flour, sugar, butter, chips])
		);
		const fin = save({
			recipeId: id,
			stopStageId: stageId(id, 'Bake'),
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Bulk dough'),
				lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
			},
			count: 48
		});
		expect(sessionMakeItems(fin.sessionId)).toEqual([salt]);
		expect(onHand(flour)).toBe(9500);
		expect(onHand(salt)).toBe(9995);
		expect(getLot(db, bulk.lotIds[0])).toMatchObject({ remainingBase: 0, status: 'closed' });
	});

	it('lot cost is the actual cost of what went in', () => {
		const id = chocolateChip();
		// Prep 500x1 + 200x2 = 900; Bulk 250x3 + 300x4 = 1950.
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		expect(lotRows(bulk.lotIds)[0].unitCostCents).toBeCloseTo(2850, 9);
		expect(
			db.select().from(makeSessions).where(eq(makeSessions.id, bulk.sessionId)).get()
		).toMatchObject({ costCents: 2850, costIncomplete: false, batches: 1 });
		// The lot used (2850) + salt 5 + gas 40 + bags 48 x 1 = 2943, over 46 cookies.
		const fin = save({
			recipeId: id,
			stopStageId: stageId(id, 'Bake'),
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Bulk dough'),
				lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
			},
			count: 46
		});
		const session = getSession(db, fin.sessionId)!;
		expect(session.costCents).toBeCloseTo(2943, 9);
		expect(session.lines.map((l) => [l.kind, l.itemName ?? l.description, l.costCents])).toEqual([
			['lot', 'Chocolate chip - Bulk dough', 2850],
			['ingredient', 'Flaky salt', 5],
			['extra', 'Oven gas', 40],
			['extra', 'Bag', 48]
		]);
		expect(lotRows(fin.lotIds)[0].unitCostCents).toBeCloseTo(2943 / 46, 9);
	});

	it('marks the cost incomplete for a line it cannot convert, without deducting it', () => {
		const id = chocolateChip();
		const draft = toDraft(getRecipe(db, id)!);
		draft.lines.push(
			ingDraft(salt, { amount: '1', unit: 'cup', stage: stageId(id, 'Dough balls') })
		);
		saveRecipe(db, draft, id);
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), count: 48 });
		expect(getSession(db, r.sessionId)!.costIncomplete).toBe(true);
		expect(onHand(salt)).toBe(9995);
	});

	it('a count of 0 saves the session with no lot', () => {
		const id = chocolateChip();
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough'), count: 0 });
		expect(r.lotIds).toEqual([]);
		const session = getSession(db, r.sessionId)!;
		expect(session.lots).toEqual([]);
		expect(session.costCents).toBeCloseTo(2850, 9);
		expect(onHand(butter)).toBe(9750);
	});

	it('warns when the count is far from expected, but saves', () => {
		const id = chocolateChip();
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), count: 30 });
		expect(r.warnings).toEqual(['Expected about 48 dough balls']);
		expect(r.lotIds).toHaveLength(1);
		expect(
			save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), count: 40 }).warnings
		).toEqual([]);
		// A weighed dough reads in the unit it's shown in, not grams.
		const dough = saveRecipe(
			db,
			recipeDraft({
				name: 'Shortbread',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '1.5', amountUnit: 'kg' })]
			})
		);
		expect(
			save({ recipeId: dough, stopStageId: stageId(dough, 'Make'), count: 900 }).warnings
		).toEqual(['Expected about 1.5 kg']);
	});

	it('defaults a lot to where that item was stored last', () => {
		const { id, dough } = cutouts();
		const mix = stageId(dough, 'Mix dough');
		save({ recipeId: dough, stopStageId: mix, location: 'freezer' });
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Decorate'), count: 24 });
		const child = getSession(db, r.sessionId)!.children.find(
			(c) => c.recipeName === 'Sugar cookie dough'
		)!;
		expect(child.lots[0].location).toBe('freezer');
		const icing = getSession(db, r.sessionId)!.children.find(
			(c) => c.recipeName === 'Royal icing'
		)!;
		expect(icing.lots[0].location).toBe('fridge');
	});

	it('makes a linked ingredient inline and keeps the extra', () => {
		const { id, icing } = cutouts();
		const key = linkKey(id, 'Royal icing');
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'make' } }
		});
		const parent = getSession(db, r.sessionId)!;
		expect(parent.children.map((c) => c.recipeName).sort()).toEqual([
			'Royal icing',
			'Sugar cookie dough'
		]);
		const child = parent.children.find((c) => c.recipeName === 'Royal icing')!;
		expect(child).toMatchObject({ parentSessionId: r.sessionId, batches: 1 });
		expect(child.lots[0]).toMatchObject({ madeBase: 600, remainingBase: 400, status: 'open' });
		expect(getItem(db, outputOf(icing, 'Make'))!.onHandBase).toBe(400);
		// The parent used 200 g of it at the child's cost: 300 g sugar x 2 = 600 over 600 g.
		const used = parent.lines.find((l) => l.kind === 'lot' && l.itemName === 'Royal icing')!;
		expect(used).toMatchObject({ qtyBase: 200, lotId: child.lots[0].id });
		expect(used.costCents).toBeCloseTo(200, 9);
		// The dough chain is made inline at the needed batches and used up.
		const dough = parent.children.find((c) => c.recipeName === 'Sugar cookie dough')!;
		expect(dough.lots[0]).toMatchObject({ madeBase: 1, remainingBase: 0, status: 'closed' });
		// Sugar: dough 200 + icing 300.
		expect(onHand(sugar)).toBe(9500);
		expect(onHand(flour)).toBe(10000 - 500 - 20);
	});

	it('makes a linked ingredient in whole batches by default, or as many as asked', () => {
		const { id } = cutouts();
		const icingOf = (sessionId: string) =>
			getSession(db, sessionId)!.children.find((c) => c.recipeName === 'Royal icing')!;
		// No choice sent: make it now, one whole batch for the 1/3 batch needed.
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Decorate'), count: 24 });
		expect(icingOf(r.sessionId).batches).toBe(1);
		expect(icingOf(r.sessionId).lots[0]).toMatchObject({ madeBase: 600, remainingBase: 400 });
		expect(r.warnings).toEqual([]);
		// Three batches of Cutouts need 600 g: still one batch, nothing left.
		const three = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			from: { kind: 'scratch', batches: 3 },
			count: 72
		});
		expect(icingOf(three.sessionId).lots[0]).toMatchObject({ madeBase: 600, remainingBase: 0 });
		// Asking for less than needed saves with a warning and uses what was made.
		const key = linkKey(id, 'Royal icing');
		const less = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'make', batches: 0.25 } }
		});
		expect(less.warnings).toEqual(['Made less Royal icing than needed']);
		const used = getSession(db, less.sessionId)!.lines.find((l) => l.itemName === 'Royal icing')!;
		expect(used.qtyBase).toBe(150);
	});

	it('rolls everything back when a later link is refused', () => {
		const { id, dough } = cutouts();
		const d = save({ recipeId: dough, stopStageId: stageId(dough, 'Mix dough') });
		const sessions = db.select().from(makeSessions).all().length;
		const moves = db.select().from(stockMovements).all().length;
		const lines = db.select().from(makeSessionLines).all().length;
		const key = linkKey(id, 'Royal icing');
		expect(
			message(() =>
				save({
					recipeId: id,
					stopStageId: stageId(id, 'Decorate'),
					count: 24,
					links: { [key]: { kind: 'use', lots: [{ lotId: d.lotIds[0], qtyBase: 1 }] } }
				})
			)
		).toBe('Pick lots of Royal icing');
		expect(db.select().from(makeSessions).all()).toHaveLength(sessions);
		expect(db.select().from(makeSessionLines).all()).toHaveLength(lines);
		expect(db.select().from(stockMovements).all()).toHaveLength(moves);
		expect(getLot(db, d.lotIds[0])!.remainingBase).toBe(1);
		expect(onHand(flour)).toBe(9500);
	});

	it('offers no stops in a sibling chain of the start, and refuses one', () => {
		const dough = sugarCookieDough();
		const icing = royalIcing();
		const id = saveRecipe(
			db,
			recipeDraft({
				name: 'Sandwich cookies',
				yieldCount: '12',
				stages: [stageDraft({ key: 'asm', name: 'Assemble', countLabel: 'cookie' })],
				lines: [
					ingDraft(outputOf(dough, 'Mix dough'), { amount: '1', unit: 'batch', stage: 'asm' }),
					ingDraft(outputOf(icing, 'Make'), { amount: '300', unit: 'g', stage: 'asm' })
				]
			})
		);
		const d = save({ recipeId: dough, stopStageId: stageId(dough, 'Mix dough') });
		const from = {
			kind: 'lots' as const,
			stageId: stageId(dough, 'Mix dough'),
			lots: [{ lotId: d.lotIds[0], qtyBase: 1 }]
		};
		const plan = planSession(db, { recipeId: id, from });
		expect(plan.stops.map((s) => s.label)).toEqual(['Finish - store Sandwich cookies']);
		// The icing chain comes after the dough chain, so it's a choice.
		expect(plan.linkChoices.map((c) => [c.itemName, c.neededBase])).toEqual([['Royal icing', 300]]);
		expect(message(() => save({ recipeId: id, stopStageId: stageId(icing, 'Make'), from }))).toBe(
			'Choose a stage after where you started'
		);
		// From scratch both chains are made inline, at exactly what's needed.
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Assemble'), count: 12 });
		const kids = getSession(db, r.sessionId)!.children;
		expect(kids.map((c) => [c.recipeName, c.batches])).toEqual([
			['Sugar cookie dough', 1],
			['Royal icing', 0.5]
		]);
	});

	it('marks the cost incomplete for an extra with no cost', () => {
		const id = chocolateChip();
		db.update(recipeLines)
			.set({ costCents: null })
			.where(eq(recipeLines.description, 'Oven gas'))
			.run();
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Bake'), count: 48 });
		expect(getSession(db, r.sessionId)!.costIncomplete).toBe(true);
	});

	it('uses linked lots on hand when chosen', () => {
		const { id, icing } = cutouts();
		const icingLot = save({ recipeId: icing, stopStageId: stageId(icing, 'Make'), count: 600 });
		const key = linkKey(id, 'Royal icing');
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'use', lots: [{ lotId: icingLot.lotIds[0], qtyBase: 250 }] } }
		});
		expect(getSession(db, r.sessionId)!.children.map((c) => c.recipeName)).toEqual([
			'Sugar cookie dough'
		]);
		expect(getLot(db, icingLot.lotIds[0])!.remainingBase).toBe(350);
	});

	it('stopping inside a linked chain saves only the child', () => {
		const { id, dough } = cutouts();
		const before = db.select().from(makeSessions).all().length;
		const r = save({
			recipeId: id,
			stopStageId: stageId(dough, 'Mix dough'),
			from: { kind: 'scratch', batches: 2 },
			count: 2,
			location: 'freezer'
		});
		const rows = db.select().from(makeSessions).all();
		expect(rows.length - before).toBe(1);
		expect(getSession(db, r.sessionId)).toMatchObject({
			recipeName: 'Sugar cookie dough',
			parentSessionId: null,
			batches: 2,
			stopStageName: 'Mix dough'
		});
		expect(lotRows(r.lotIds)[0]).toMatchObject({ madeBase: 2, location: 'freezer' });
		expect(onHand(flour)).toBe(9000);
	});

	it('continues Cutouts from dough on hand', () => {
		const { id, dough } = cutouts();
		const mix = stageId(dough, 'Mix dough');
		const d = save({
			recipeId: dough,
			stopStageId: mix,
			from: { kind: 'scratch', batches: 1.5 },
			count: 1.5
		});
		const start = {
			kind: 'lots' as const,
			stageId: mix,
			lots: [{ lotId: d.lotIds[0], qtyBase: 1 }]
		};
		expect(planSession(db, { recipeId: id, from: start }).batches).toBeCloseTo(1, 9);
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Roll & cut'),
			from: start,
			count: 24
		});
		const s = getSession(db, r.sessionId)!;
		expect(s.children).toEqual([]);
		expect(s.lines.filter((l) => l.kind === 'lot').map((l) => l.qtyBase)).toEqual([1]);
		expect(getLot(db, d.lotIds[0])!.remainingBase).toBeCloseTo(0.5, 9);
	});

	it('continues Cutouts from a dough kit as a child session', () => {
		const dough = saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookie dough',
				stages: [
					stageDraft({ key: 'prep', name: 'Prep', kit: true, unit: 'batch' }),
					stageDraft({ key: 'mix', name: 'Mix dough', unit: 'batch' })
				],
				lines: [
					ingDraft(flour, { amount: '500', stage: 'prep' }),
					ingDraft(sugar, { amount: '200', stage: 'mix' })
				]
			})
		);
		const id = saveRecipe(
			db,
			recipeDraft({
				name: 'Cutouts',
				yieldCount: '24',
				stages: [stageDraft({ key: 'roll', name: 'Roll & cut', countLabel: 'cookie' })],
				lines: [
					ingDraft(outputOf(dough, 'Mix dough'), { amount: '2', unit: 'batch', stage: 'roll' })
				]
			})
		);
		const kit = save({ recipeId: dough, stopStageId: stageId(dough, 'Prep'), count: 1 });
		expect(startingPoints(db, id)!.sections.map((s) => s.stageName)).toEqual(['Prep', 'Mix dough']);
		const from = {
			kind: 'lots' as const,
			stageId: stageId(dough, 'Prep'),
			lots: [{ lotId: kit.lotIds[0], qtyBase: 1 }]
		};
		const plan = planSession(db, { recipeId: id, from });
		expect(plan.batches).toBeCloseTo(0.5, 9);
		expect(plan.blocks[0].done).toBe(false);
		expect(plan.blocks[0].links[0].stages.map((s) => s.done)).toEqual([true, false]);
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Roll & cut'), from, count: 12 });
		const s = getSession(db, r.sessionId)!;
		expect(s.children).toHaveLength(1);
		expect(s.children[0]).toMatchObject({
			recipeName: 'Sugar cookie dough',
			startStageId: from.stageId
		});
		expect(s.children[0].lots[0]).toMatchObject({ madeBase: 1, remainingBase: 0 });
		expect(getLot(db, kit.lotIds[0])).toMatchObject({ remainingBase: 0, status: 'closed' });
		// Flour came out once, with the kit; sugar with the child session.
		expect(onHand(flour)).toBe(9500);
		expect(onHand(sugar)).toBe(9800);
	});

	it("re-syncs a made item's setup when storing after its old lots are gone", () => {
		const id = chocolateChip();
		const ballsId = stageId(id, 'Dough balls');
		const item = outputOf(id, 'Dough balls');
		const first = save({ recipeId: id, stopStageId: ballsId, count: 48 });
		const draft = toDraft(getRecipe(db, id)!);
		draft.stages = draft.stages.map((s) => (s.key === ballsId ? { ...s, unit: 'batch' } : s));
		saveRecipe(db, draft, id);
		// Its lot is still open, so the item keeps counting dough balls; a new lot does too.
		expect(getItem(db, item)).toMatchObject({ dimension: 'count', basePerBatch: 48 });
		const stale = save({ recipeId: id, stopStageId: ballsId, count: 48 });
		expect(stale.warnings).toEqual([
			'Chocolate chip - Dough balls is still stored under its old setup - new lots use it too'
		]);
		expect(lotRows(stale.lotIds)[0]).toMatchObject({ basePerBatch: 48, unitLabel: 'dough ball' });
		// Once the old lots are gone, storing re-syncs the item from the stage.
		countLot(db, first.lotIds[0], { remainingBase: 0, occurredAt: T0 + 1, userId: null });
		countLot(db, stale.lotIds[0], { remainingBase: 0, occurredAt: T0 + 1, userId: null });
		const fresh = save({ recipeId: id, stopStageId: ballsId, count: 1 });
		expect(fresh.warnings).toEqual([]);
		expect(getItem(db, item)).toMatchObject({ dimension: 'batch', basePerBatch: 1 });
		expect(lotRows(fresh.lotIds)[0]).toMatchObject({ basePerBatch: 1, unitLabel: 'batch' });
	});

	it('refuses a stop before the start and a negative count', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		const from = {
			kind: 'lots' as const,
			stageId: stageId(id, 'Bulk dough'),
			lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
		};
		expect(message(() => save({ recipeId: id, stopStageId: stageId(id, 'Prep'), from }))).toBe(
			'Choose a stage after where you started'
		);
		expect(message(() => save({ recipeId: id, stopStageId: stageId(id, 'Bake'), count: -1 }))).toBe(
			'Enter how many you made'
		);
		expect(
			message(() =>
				save({
					recipeId: id,
					stopStageId: stageId(id, 'Bake'),
					from: { kind: 'scratch', batches: 0 }
				})
			)
		).toBe('Enter how many batches');
		// Nothing was written by the refused saves.
		expect(db.select().from(makeSessions).all()).toHaveLength(1);
	});

	it("doesn't deduct a made item whose stage has no amount per batch, and says why", () => {
		const glaze = saveRecipe(
			db,
			recipeDraft({
				name: 'Glaze',
				stages: [stageDraft({ unit: 'mass', amountPerBatch: '', amountUnit: 'g' })],
				lines: [ingDraft(sugar, { amount: '300' })]
			})
		);
		const glazeItem = outputOf(glaze, 'Make');
		const buns = saveRecipe(
			db,
			recipeDraft({
				name: 'Buns',
				stages: [stageDraft({ key: 'b', name: 'Bake', unit: 'count', countLabel: 'bun' })],
				lines: [
					ingDraft(flour, { amount: '100', stage: 'b' }),
					ingDraft(glazeItem, { amount: '200', unit: 'g', stage: 'b' })
				]
			})
		);
		const plan = planSession(db, { recipeId: buns, from: { kind: 'scratch', batches: 1 } });
		const line = plan.blocks[0].lines.find((l) => l.itemId === glazeItem)!;
		expect(line).toMatchObject({
			qtyBase: null,
			warning: 'Glaze: add how much one batch makes to use it from stock'
		});
		const r = save({ recipeId: buns, stopStageId: stageId(buns, 'Bake'), count: 12 });
		expect(sessionMakeItems(r.sessionId)).toEqual([flour]);
		expect(getSession(db, r.sessionId)!.costIncomplete).toBe(true);
		expect(onHand(glazeItem)).toBe(0);
	});

	it('keeps a backdated session just after a same-day lot it used, and refuses an earlier day', () => {
		const id = chocolateChip();
		const later = T0 + 3 * 3_600_000;
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough'), occurredAt: later });
		const from = {
			kind: 'lots' as const,
			stageId: stageId(id, 'Bulk dough'),
			lots: [{ lotId: bulk.lotIds[0], qtyBase: 1 }]
		};
		// Backdated to the same day (noon), before the dough was stored that afternoon.
		const balls = save({ recipeId: id, stopStageId: stageId(id, 'Dough balls'), from, count: 48 });
		expect(getSession(db, balls.sessionId)!.occurredAt).toBe(later + 1);
		expect(lotRows(balls.lotIds)[0].occurredAt).toBe(later + 1);
		const moves = db
			.select()
			.from(stockMovements)
			.innerJoin(makeSessionLines, eq(makeSessionLines.id, stockMovements.makeLineId))
			.where(eq(makeSessionLines.sessionId, balls.sessionId))
			.all();
		expect(moves.every((m) => m.stock_movements.occurredAt === later + 1)).toBe(true);
		// The day before the lot was made is refused.
		const dough = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough'), occurredAt: later });
		expect(
			message(() =>
				save({
					recipeId: id,
					stopStageId: stageId(id, 'Dough balls'),
					from: { ...from, lots: [{ lotId: dough.lotIds[0], qtyBase: 1 }] },
					occurredAt: T0 - DAY
				})
			)
		).toBe("Can't be before the day it was made");
	});
});

describe('voidSession', () => {
	it('voiding a parent voids its children', () => {
		const { id, icing } = cutouts();
		const key = linkKey(id, 'Royal icing');
		const r = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'make', batches: 1 } }
		});
		const parent = getSession(db, r.sessionId)!;
		const child = parent.children[0];
		expect(message(() => voidSession(db, child.id, 'oops', T0 + 5))).toBe(
			'Void the session it was made in'
		);
		voidSession(db, r.sessionId, 'Wrong recipe', T0 + 5);
		const all = db.select().from(makeSessions).all();
		expect(all.every((s) => s.voidedAt === T0 + 5 && s.voidReason === 'Wrong recipe')).toBe(true);
		const ids = [...r.lotIds, ...parent.children.flatMap((c) => c.lots.map((l) => l.id))];
		expect(lotRows(ids).every((l) => l.voidedAt !== null)).toBe(true);
		expect(onHand(sugar)).toBe(10000);
		expect(onHand(flour)).toBe(10000);
		expect(onHand(outputOf(icing, 'Make'))).toBe(0);
		expect(onHand(outputOf(id, 'Decorate'))).toBe(0);
		const live = db
			.select()
			.from(stockMovements)
			.where(inArray(stockMovements.type, ['make', 'lot_in', 'lot_use']))
			.all()
			.filter((m) => m.voidedAt === null);
		expect(live).toEqual([]);
		expect(getSession(db, r.sessionId)!.voided).toBe(true);
	});

	it('refuses to void a session whose lot was used by another session', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough'), count: 1 });
		const fin = save({
			recipeId: id,
			stopStageId: stageId(id, 'Bake'),
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Bulk dough'),
				lots: [{ lotId: bulk.lotIds[0], qtyBase: 0.5 }]
			},
			count: 24
		});
		expect(message(() => voidSession(db, bulk.sessionId, 'oops', T0 + 5))).toBe(
			'Void the session that used this first'
		);
		voidSession(db, fin.sessionId, 'oops', T0 + 5);
		expect(getLot(db, bulk.lotIds[0])!.remainingBase).toBe(1);
		voidSession(db, bulk.sessionId, 'oops', T0 + 6);
		expect(onHand(butter)).toBe(10000);
	});

	it("refuses to void a parent when the extra in a child's lot was used elsewhere", () => {
		const { id } = cutouts();
		const key = linkKey(id, 'Royal icing');
		const first = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'make', batches: 1 } }
		});
		const icingLot = getSession(db, first.sessionId)!.children.find(
			(c) => c.recipeName === 'Royal icing'
		)!.lots[0].id;
		save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			links: { [key]: { kind: 'use', lots: [{ lotId: icingLot, qtyBase: 200 }] } }
		});
		expect(message(() => voidSession(db, first.sessionId, 'oops', T0 + 5))).toBe(
			'Void the session that used this first'
		);
	});

	it('refuses while a made lot is tossed, and voids a counted lot with its session', () => {
		const id = chocolateChip();
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		countLot(db, r.lotIds[0], { remainingBase: 0.9, occurredAt: T0 + 1, userId: null });
		writeOffLot(db, r.lotIds[0], {
			kind: 'tossed',
			reason: 'Dropped',
			occurredAt: T0 + 2,
			userId: null
		});
		expect(message(() => voidSession(db, r.sessionId, 'oops', T0 + 5))).toBe(
			'Undo the return or toss of its lot first'
		);
		undoLotClose(db, r.lotIds[0], 'Mis-tap', T0 + 3);
		voidSession(db, r.sessionId, 'oops', T0 + 5);
		expect(onHand(outputOf(id, 'Bulk dough'))).toBe(0);
		expect(onHand(butter)).toBe(10000);
	});

	it('refuses to put stock back into a lot that was since tossed', () => {
		const id = chocolateChip();
		const bulk = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough'), count: 1.5 });
		const lotId = bulk.lotIds[0];
		const balls = save({
			recipeId: id,
			stopStageId: stageId(id, 'Dough balls'),
			from: {
				kind: 'lots',
				stageId: stageId(id, 'Bulk dough'),
				lots: [{ lotId, qtyBase: 1 }]
			},
			count: 48
		});
		writeOffLot(db, lotId, { kind: 'tossed', reason: 'Dry', occurredAt: T0 + 1, userId: null });
		expect(message(() => voidSession(db, balls.sessionId, 'Oops', T0 + 2))).toBe(
			'Undo the return or toss of that lot first'
		);
		expect(getSession(db, balls.sessionId)!.voided).toBe(false);
		undoLotClose(db, lotId, 'Not dry', T0 + 3);
		voidSession(db, balls.sessionId, 'Oops', T0 + 4);
		expect(getLot(db, lotId)).toMatchObject({ status: 'open', remainingBase: 1.5 });
	});

	it('needs a reason', () => {
		const id = chocolateChip();
		const r = save({ recipeId: id, stopStageId: stageId(id, 'Bulk dough') });
		expect(message(() => voidSession(db, r.sessionId, ' ', T0 + 5))).toBe(
			'Give a reason for voiding'
		);
	});
});

describe('startingPoints', () => {
	it('startingPoints lists linked dough lots for Cutouts and has no money', () => {
		const { id, dough } = cutouts();
		const mix = stageId(dough, 'Mix dough');
		const d = save({ recipeId: dough, stopStageId: mix, count: 1 });
		const sp = startingPoints(db, id)!;
		expect(sp.recipe).toEqual({ id, name: 'Cutouts', yieldCount: 24 });
		expect(sp.sections.map((s) => [s.recipeName, s.stageName, s.lots.map((l) => l.id)])).toEqual([
			['Sugar cookie dough', 'Mix dough', d.lotIds],
			['Cutouts', 'Roll & cut', []]
		]);
		expect(sp.finished).toEqual({ itemName: 'Cutouts', amountText: '0 cookies' });
		expect(JSON.stringify(sp)).not.toMatch(/cents|cost|price/i);
	});

	it("shows the finished item's total and skips the finished stage as a section", () => {
		const id = chocolateChip();
		save({ recipeId: id, stopStageId: stageId(id, 'Bake'), count: 36 });
		const sp = startingPoints(db, id)!;
		expect(sp.sections.map((s) => s.stageName)).toEqual(['Prep', 'Bulk dough', 'Dough balls']);
		expect(sp.finished).toEqual({ itemName: 'Chocolate chip', amountText: '36 cookies' });
	});
});

describe('listSessions', () => {
	it('lists newest first with children nested', () => {
		const { id, dough } = cutouts();
		const a = save({ recipeId: dough, stopStageId: stageId(dough, 'Mix dough') });
		const b = save({
			recipeId: id,
			stopStageId: stageId(id, 'Decorate'),
			count: 24,
			occurredAt: T0 + DAY
		});
		const list = listSessions(db, { limit: 10 });
		expect(list.map((s) => s.id)).toEqual([b.sessionId, a.sessionId]);
		expect(list[0].children).toHaveLength(2);
		expect(listSessions(db, { limit: 1 })).toHaveLength(1);
	});
});
