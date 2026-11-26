import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { stockMovements, writeOffs } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { listMovements, recordOpening } from '../../src/lib/server/inventory/ledger';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import {
	getKit,
	listKits,
	markPrepped,
	prepSheet,
	returnKit,
	tossKit,
	undoKitClose,
	voidKit,
	waitingKitsFor
} from '../../src/lib/server/kitchen/prep';
import type { RecipeDraft, RecipeLineDraft } from '../../src/lib/recipe-draft';

const T = Date.UTC(2026, 10, 20);
const day = 86_400_000;

let db: AppDb;
let flour: string;
let sugar: string;
let chips: string;
let recipeId: string;

const mass = (name: string) =>
	createItem(db, { name, kind: 'ingredient', dimension: 'mass', displayUnit: 'g' }).id;
const open = (itemId: string, qtyBase: number, totalCents: number) =>
	recordOpening(db, {
		itemId,
		qtyBase,
		unitCostCents: totalCents / qtyBase,
		occurredAt: T - day,
		userId: null
	});

const ing = (itemId: string, amount: string, unit: string, container: string | null) =>
	({
		key: 'l' + Math.random(),
		kind: 'ingredient',
		itemId,
		amount,
		unit,
		container
	}) as RecipeLineDraft;

const draft = (over: Partial<RecipeDraft> = {}): RecipeDraft => ({
	name: 'Cookies',
	yieldCount: '12',
	productId: '',
	method: '',
	notes: '',
	containers: [
		{ key: 'c1', name: 'Dry mix' },
		{ key: 'c2', name: 'Sugar' }
	],
	lines: [ing(flour, '500', 'g', 'c1'), ing(sugar, '200', 'g', 'c2'), ing(chips, '100', 'g', null)],
	...over
});

const onHand = (id: string) => getItem(db, id)!.onHandBase;
const kitCost = 500 * (499 / 2267.96) + 200 * (320 / 1814.37);
const prep = (over: Partial<Parameters<typeof markPrepped>[1]> = {}) =>
	markPrepped(db, { recipeId, batches: 1, combined: false, occurredAt: T, userId: null, ...over });

function messageOf(fn: () => unknown): string {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).message;
	}
	return expect.unreachable();
}

beforeEach(() => {
	db = openDb(':memory:');
	flour = mass('Flour');
	sugar = mass('Sugar');
	chips = mass('Chocolate chips');
	open(flour, 2267.96, 499);
	open(sugar, 1814.37, 320);
	open(chips, 1000, 800);
	recipeId = saveRecipe(db, draft());
});

describe('prep kits', () => {
	it('a prep sheet has one set per batch, or one combined set', () => {
		const sheet = prepSheet(db, recipeId, 3, false);
		expect(sheet.sets.map((s) => s.label)).toEqual(['Batch 1', 'Batch 2', 'Batch 3']);
		for (const set of sheet.sets) {
			expect(set.containers.map((c) => [c.number, c.name])).toEqual([
				[1, 'Dry mix'],
				[2, 'Sugar']
			]);
			const line = set.containers[0].lines[0];
			expect(line.itemName).toBe('Flour');
			expect(`${line.amountText} ${line.unitLabel}`).toBe('500 g');
		}
		const combined = prepSheet(db, recipeId, 3, true);
		expect(combined.sets).toHaveLength(1);
		expect(combined.sets[0].label).toBe('All 3 batches');
		const flourLine = combined.sets[0].containers[0].lines[0];
		expect(`${flourLine.amountText} ${flourLine.unitLabel}`).toBe('1500 g');
		expect(flourLine.qtyBase).toBeCloseTo(1500);
		const names = [sheet, combined].flatMap((s) =>
			s.sets.flatMap((set) => set.containers.flatMap((c) => c.lines.map((l) => l.itemName)))
		);
		expect(names).not.toContain('Chocolate chips');
		expect(sheet.warnings).toEqual([]);
	});

	it('a prep sheet warns when short for all the batches', () => {
		const sheet = prepSheet(db, recipeId, 5, false);
		expect(sheet.warnings).toEqual(['Short on Flour: need 2500 g, have 2267.96 g']);
	});

	it('marking prepped makes one kit per batch and deducts container lines only', () => {
		const ids = prep({ batches: 2 });
		expect(ids).toHaveLength(2);
		expect(onHand(flour)).toBeCloseTo(2267.96 - 1000);
		expect(onHand(sugar)).toBeCloseTo(1814.37 - 400);
		expect(onHand(chips)).toBeCloseTo(1000);
		for (const id of ids) {
			const kit = getKit(db, id)!;
			expect(kit.status).toBe('waiting');
			expect(kit.batches).toBe(1);
			expect(kit.combined).toBe(false);
			expect(kit.costCents).toBeCloseTo(kitCost, 6);
			expect(kit.costIncomplete).toBe(false);
			expect(kit.containers.map((c) => c.name)).toEqual(['Dry mix', 'Sugar']);
		}
		const flourPrep = listMovements(db, flour).filter((m) => m.type === 'prep');
		expect(flourPrep).toHaveLength(2);
		expect(flourPrep[0].qtyBase).toBeCloseTo(-500);
		expect(flourPrep[0].unitCostCents).toBeCloseTo(499 / 2267.96);
		expect(flourPrep[0].prepKitLineId).not.toBeNull();
		expect(listKits(db, { status: 'waiting' }).map((k) => k.id)).toEqual(ids);
		expect(waitingKitsFor(db, recipeId).map((k) => k.id)).toEqual(ids);
	});

	it('combined makes one kit for all batches', () => {
		const ids = prep({ batches: 3, combined: true });
		expect(ids).toHaveLength(1);
		const kit = getKit(db, ids[0])!;
		expect(kit.batches).toBe(3);
		expect(kit.combined).toBe(true);
		expect(kit.costCents).toBeCloseTo(3 * kitCost, 6);
		const line = kit.containers[0].lines[0];
		expect(line.qty).toBe(1500);
		expect(`${line.amountText} ${line.unitLabel}`).toBe('1500 g');
		expect(onHand(flour)).toBeCloseTo(2267.96 - 1500);
	});

	it('a line with no conversion is not deducted and marks the kit cost incomplete', () => {
		saveRecipe(
			db,
			draft({ lines: [ing(flour, '2', 'cup', 'c1'), ing(sugar, '200', 'g', 'c2')] }),
			recipeId
		);
		const sheet = prepSheet(db, recipeId, 1, false);
		expect(sheet.warnings[0]).toMatch(/^Flour: Add how much 1 cup weighs/);
		const [id] = prep();
		const kit = getKit(db, id)!;
		expect(kit.costIncomplete).toBe(true);
		expect(kit.costCents).toBeCloseTo(200 * (320 / 1814.37), 6);
		const line = kit.containers[0].lines[0];
		expect(line.qtyBase).toBeNull();
		expect(line.costCents).toBe(0);
		expect(kit.warnings[0]).toMatch(/^Flour: Add how much 1 cup weighs/);
		expect(listMovements(db, flour).filter((m) => m.type === 'prep')).toHaveLength(0);
		expect(onHand(flour)).toBeCloseTo(2267.96);
		expect(onHand(sugar)).toBeCloseTo(1814.37 - 200);
	});

	it('a line with no cost yet marks the kit cost incomplete', () => {
		const free = mass('Salt');
		saveRecipe(
			db,
			draft({ lines: [ing(flour, '500', 'g', 'c1'), ing(free, '5', 'g', 'c2')] }),
			recipeId
		);
		const kit = getKit(db, prep()[0])!;
		expect(kit.costIncomplete).toBe(true);
		expect(onHand(free)).toBeCloseTo(-5);
	});

	it('prep can drive stock negative', () => {
		expect(() => prep({ batches: 10 })).not.toThrow();
		expect(onHand(flour)).toBeLessThan(0);
	});

	it('returning a kit restores stock at the kit cost without moving the average', () => {
		const [id] = prep();
		const kitLine = getKit(db, id)!.containers[0].lines[0];
		// A later, dearer stock-up moves the average away from the kit's cost.
		recordOpening(db, {
			itemId: flour,
			qtyBase: 1000,
			unitCostCents: 1,
			occurredAt: T + day,
			userId: null
		});
		const avgBefore = getItem(db, flour)!.avgCostCentsPerBase;
		returnKit(db, id, { occurredAt: T + 2 * day, userId: 'u1' });
		expect(onHand(flour)).toBeCloseTo(2267.96 + 1000);
		expect(onHand(sugar)).toBeCloseTo(1814.37);
		expect(getItem(db, flour)!.avgCostCentsPerBase).toBe(avgBefore);
		const back = listMovements(db, flour).find((m) => m.type === 'kit_return')!;
		expect(back.qtyBase).toBeCloseTo(500);
		expect(back.unitCostCents).toBe(kitLine.unitCostCents);
		expect(back.prepKitLineId).toBe(kitLine.id);
		const kit = getKit(db, id)!;
		expect(kit.status).toBe('returned');
		expect(kit.closedAt).toBe(T + 2 * day);
		expect(waitingKitsFor(db, recipeId)).toEqual([]);
		expect(listKits(db, { status: 'closed' }).map((k) => k.id)).toEqual([id]);
	});

	it('tossing a kit records waste at cost and leaves stock deducted', () => {
		const [id] = prep({ batches: 2, combined: true });
		tossKit(db, id, { occurredAt: T + day, userId: 'u1', reason: '  ' });
		const rows = db.select().from(writeOffs).all();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			kind: 'tossed',
			subject: 'prep_kit',
			prepKitId: id,
			qty: 2,
			retailCents: null,
			reason: '',
			occurredAt: T + day,
			createdBy: 'u1'
		});
		expect(rows[0].costCents).toBeCloseTo(2 * kitCost, 6);
		expect(onHand(flour)).toBeCloseTo(2267.96 - 1000);
		const kit = getKit(db, id)!;
		expect(kit.status).toBe('tossed');
		expect(kit.closedAt).toBe(T + day);
	});

	it('voiding a kit restores its deductions and keeps its rows', () => {
		const [id] = prep();
		expect(() => voidKit(db, id, ' ', T)).toThrow('Enter a reason');
		voidKit(db, id, 'Wrong recipe', T + day);
		expect(onHand(flour)).toBeCloseTo(2267.96);
		const kit = getKit(db, id)!;
		expect(kit.voided).toBe(true);
		expect(kit.voidReason).toBe('Wrong recipe');
		const voided = db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'prep')))
			.all();
		expect(voided).toHaveLength(1);
		expect(voided[0].voidedAt).toBe(T + day);
		expect(waitingKitsFor(db, recipeId)).toEqual([]);
	});

	it('editing the recipe after prepping does not change the kit', () => {
		const [id] = prep();
		saveRecipe(
			db,
			draft({
				containers: [
					{ key: 'c1', name: 'Flour bin' },
					{ key: 'c2', name: 'Sugar' }
				],
				lines: [ing(flour, '700', 'g', 'c1'), ing(sugar, '200', 'g', 'c2')]
			}),
			recipeId
		);
		const kit = getKit(db, id)!;
		expect(kit.containers[0].name).toBe('Dry mix');
		const line = kit.containers[0].lines[0];
		expect(`${line.amountText} ${line.unitLabel}`).toBe('500 g');
		expect(kit.costCents).toBeCloseTo(kitCost, 6);
	});

	it('only a waiting kit can be returned or tossed', () => {
		const [returned, tossed] = prep({ batches: 2 });
		returnKit(db, returned, { occurredAt: T, userId: null });
		tossKit(db, tossed, { occurredAt: T, userId: null, reason: 'Dropped' });
		for (const id of [returned, tossed]) {
			expect(messageOf(() => returnKit(db, id, { occurredAt: T, userId: null }))).toBe(
				'Only a waiting kit can be returned'
			);
			expect(messageOf(() => tossKit(db, id, { occurredAt: T, userId: null, reason: '' }))).toBe(
				'Only a waiting kit can be tossed'
			);
		}
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(db.select().from(writeOffs).all()).toHaveLength(1);

		const [voided] = prep();
		voidKit(db, voided, 'Oops', T);
		expect(messageOf(() => returnKit(db, voided, { occurredAt: T, userId: null }))).toBe(
			'Only a waiting kit can be returned'
		);
		expect(messageOf(() => tossKit(db, voided, { occurredAt: T, userId: null, reason: '' }))).toBe(
			'Only a waiting kit can be tossed'
		);
	});

	it('a line with no cost yet warns on the sheet and the kit', () => {
		const free = mass('Cocoa');
		saveRecipe(
			db,
			draft({
				containers: [{ key: 'c1', name: 'Dry mix' }],
				lines: [ing(flour, '500', 'g', 'c1'), ing(free, '50', 'g', 'c1')]
			}),
			recipeId
		);
		expect(prepSheet(db, recipeId, 2, false, T).warnings).toContain('Cocoa: no cost yet');
		const [id] = prep();
		const kit = getKit(db, id)!;
		expect(kit.costIncomplete).toBe(true);
		expect(kit.warnings).toEqual(['Cocoa: no cost yet']);
		const [combined] = prep({ batches: 2, combined: true });
		expect(getKit(db, combined)!.warnings).toEqual(['Cocoa: no cost yet']);
	});

	it('returning or tossing before the prep date is refused', () => {
		const [a, b] = prep({ batches: 2 });
		const before = { occurredAt: T - day, userId: null };
		let fields: Record<string, string> = {};
		for (const fn of [
			() => returnKit(db, a, before),
			() => tossKit(db, b, { ...before, reason: '' })
		]) {
			try {
				fn();
				expect.unreachable();
			} catch (e) {
				fields = (e as ValidationError).fields;
			}
			expect(fields).toEqual({ occurredAt: "Can't be before the prep date" });
		}
		expect(getKit(db, a)!.status).toBe('waiting');
	});

	it('returning on the prep day but earlier than the prep time is kept just after it', () => {
		const h = 3_600_000;
		const [a, b, c] = prep({ batches: 3, occurredAt: T + 15 * h });
		// A backdated day is noon: same business day, earlier clock time.
		returnKit(db, a, { occurredAt: T + 12 * h, userId: null });
		const kit = getKit(db, a)!;
		expect(kit.status).toBe('returned');
		expect(kit.closedAt).toBe(T + 15 * h + 1);
		const back = listMovements(db, flour).find((m) => m.type === 'kit_return')!;
		expect(back.occurredAt).toBe(T + 15 * h + 1);
		tossKit(db, b, { occurredAt: T + 12 * h, userId: null, reason: '' });
		expect(getKit(db, b)!.closedAt).toBe(T + 15 * h + 1);
		// The day before the prep is refused.
		expect(() => returnKit(db, c, { occurredAt: T - 12 * h, userId: null })).toThrow(
			"Can't be before the prep date"
		);
		expect(getKit(db, c)!.status).toBe('waiting');
	});

	it('undoing a return puts the kit back to waiting and the stock back out', () => {
		const [id] = prep();
		const avg = getItem(db, flour)!.avgCostCentsPerBase;
		returnKit(db, id, { occurredAt: T + day, userId: null });
		expect(onHand(flour)).toBeCloseTo(2267.96);
		expect(() => undoKitClose(db, id, ' ', T)).toThrow('Enter a reason');
		undoKitClose(db, id, 'Tapped the wrong button', T + 2 * day);
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(onHand(sugar)).toBeCloseTo(1814.37 - 200);
		expect(getItem(db, flour)!.avgCostCentsPerBase).toBeCloseTo(avg, 9);
		const kit = getKit(db, id)!;
		expect(kit).toMatchObject({ status: 'waiting', closedAt: null, voided: false });
		const rows = listMovements(db, flour, { includeVoided: true });
		expect(rows.find((m) => m.type === 'kit_return')).toMatchObject({
			voided: true,
			voidReason: 'Tapped the wrong button'
		});
		expect(rows.find((m) => m.type === 'prep')!.voided).toBe(false);
		expect(waitingKitsFor(db, recipeId).map((k) => k.id)).toEqual([id]);
		// Waiting again: it can be returned once more, or undone only once.
		expect(() => undoKitClose(db, id, 'Again', T)).toThrow(
			'Only a returned or tossed kit can be undone'
		);
		returnKit(db, id, { occurredAt: T + 3 * day, userId: null });
		expect(onHand(flour)).toBeCloseTo(2267.96);
	});

	it('undoing a toss voids the write-off and the kit waits again', () => {
		const [id] = prep();
		tossKit(db, id, { occurredAt: T + day, userId: null, reason: '' });
		undoKitClose(db, id, 'Not tossed', T + 2 * day);
		const [w] = db.select().from(writeOffs).where(eq(writeOffs.prepKitId, id)).all();
		expect(w).toMatchObject({ voidedAt: T + 2 * day, voidReason: 'Not tossed' });
		expect(getKit(db, id)).toMatchObject({ status: 'waiting', closedAt: null, voided: false });
		// A toss never moved stock, so on hand is the post-prep level throughout.
		expect(onHand(flour)).toBeCloseTo(2267.96 - 500);
		expect(waitingKitsFor(db, recipeId).map((k) => k.id)).toEqual([id]);
	});

	it('returned and tossed kits are not voided directly, and waiting kits are not undone', () => {
		const [a, b, c] = prep({ batches: 3 });
		returnKit(db, a, { occurredAt: T, userId: null });
		tossKit(db, b, { occurredAt: T, userId: null, reason: '' });
		for (const id of [a, b])
			expect(messageOf(() => voidKit(db, id, 'Oops', T))).toBe('Only a waiting kit can be voided');
		expect(messageOf(() => undoKitClose(db, c, 'Oops', T))).toBe(
			'Only a returned or tossed kit can be undone'
		);
	});

	it('a used kit is voided by voiding its batch', () => {
		const [id] = prep();
		const raw = (db as unknown as { $client: import('better-sqlite3').Database }).$client;
		raw.prepare("update prep_kits set status = 'used' where id = ?").run(id);
		expect(messageOf(() => voidKit(db, id, 'Oops', T))).toBe(
			'A used kit is voided by voiding its batch'
		);
	});

	it('batches outside 1-100 are refused', () => {
		for (const batches of [0, 101, 1.5, -1, NaN])
			expect(messageOf(() => prep({ batches }))).toBe(
				'Batches must be a whole number from 1 to 100'
			);
		expect(() => prep({ batches: 100 })).not.toThrow();
	});

	it('a recipe with no container lines is refused', () => {
		saveRecipe(db, draft({ containers: [], lines: [ing(chips, '100', 'g', null)] }), recipeId);
		expect(messageOf(() => prep())).toBe('This recipe has no prep containers');
		expect(messageOf(() => prep({ recipeId: 'nope' }))).toBe('Recipe not found');
	});
});
