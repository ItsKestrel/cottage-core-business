import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { AppDb } from '../../src/lib/server/db';
import { makeSessionLines, makeSessions } from '../../src/lib/server/db/schema';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import { avgCostAt, recordOpening } from '../../src/lib/server/inventory/ledger';
import { changeMeasure } from '../../src/lib/server/inventory/measure';
import { createVariant } from '../../src/lib/server/inventory/variants';
import { planSession, saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { sessionWarnings } from '../../src/lib/server/kitchen/make-view';
import { recipeOutline } from '../../src/lib/server/recipes/outline';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { T0, variantKit, variantLine } from './variant-fixtures';

const AT = T0 + 3_600_000;

function make(db: AppDb, recipeId: string, over: Partial<SaveInput> = {}) {
	return saveSession(db, {
		recipeId,
		stopStageId: getRecipe(db, recipeId)!.stages.at(-1)!.id,
		from: { kind: 'scratch', batches: 1 },
		count: 12,
		location: 'fridge',
		links: {},
		occurredAt: AT,
		userId: null,
		...over
	} as SaveInput);
}

const onHand = (db: AppDb, id: string) => getItem(db, id)!.onHandBase;
const session = (db: AppDb, id: string) =>
	db.select().from(makeSessions).where(eq(makeSessions.id, id)).get()!;
const sessionLines = (db: AppDb, id: string) =>
	db.select().from(makeSessionLines).where(eq(makeSessionLines.sessionId, id)).all();

describe('the outline', () => {
	it('shows a variant line in its own unit, needing its parent', () => {
		const k = variantKit();
		const id = saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.zest, '2', 'tbsp')] })
		);
		const lines = recipeOutline(k.db, id, 2)!.blocks[0].lines;
		expect(lines[0]).toMatchObject({
			itemId: k.egg,
			itemName: 'Egg yolk',
			qty: 6,
			amountText: '6',
			unitLabel: 'yolk',
			qtyBase: 6,
			warning: null,
			variant: { id: k.yolk, name: 'Egg yolk', countParent: true }
		});
		expect(lines[1]).toMatchObject({ itemId: k.lemon, unitLabel: 'tbsp', qtyBase: 4 });
	});
});

describe('a make', () => {
	it('yolks and whites take the eggs once', () => {
		const k = variantKit();
		const id = saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')] })
		);
		const r = make(k.db, id);
		expect(onHand(k.db, k.egg)).toBe(6);
		expect(session(k.db, r.sessionId).costCents).toBeCloseTo(180, 9);
		const lines = sessionLines(k.db, r.sessionId).filter((l) => l.kind === 'ingredient');
		expect(lines.map((l) => [l.itemId, l.itemName, l.variantName, l.qty, l.qtyBase])).toEqual([
			[k.egg, 'Egg', 'Egg yolk', 3, 3],
			[k.egg, 'Egg', 'Egg white', 6, 3]
		]);
		expect(lines[0].variantId).toBe(k.yolk);
	});

	it('a line that takes none of its parent moves no stock', () => {
		const k = variantKit();
		const id = saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.white, '6', 'each'), variantLine(k.yolk, '3', 'each')] })
		);
		const r = make(k.db, id);
		expect(onHand(k.db, k.egg)).toBe(6);
		const yolks = sessionLines(k.db, r.sessionId).find((l) => l.variantName === 'Egg yolk')!;
		expect(yolks).toMatchObject({ qty: 3, qtyBase: 0, costCents: 0 });
	});

	it('direct use in another stage is added on top', () => {
		const k = variantKit();
		const id = saveRecipe(
			k.db,
			recipeDraft({
				stages: [
					stageDraft({ key: 'a', name: 'Batter', stores: false }),
					stageDraft({ key: 'b', name: 'Finish' })
				],
				lines: [
					ingDraft(k.lemon, { amount: '1', unit: 'each', stage: 'a' }),
					// ⅓ lemon of juice, rounded up to a whole lemon on top of the one used whole.
					variantLine(k.juice, '1', 'tbsp', { stage: 'b' })
				]
			})
		);
		make(k.db, id);
		expect(onHand(k.db, k.lemon)).toBe(6 - 2);
	});

	it('count parents round up after scaling', () => {
		const k = variantKit();
		// ⅔ lemon of zest a batch.
		const id = saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.zest, '2', 'tsp')] }));
		make(k.db, id, { from: { kind: 'scratch', batches: 2 } });
		expect(onHand(k.db, k.lemon)).toBe(6 - 2);
	});

	it('a mass parent is not rounded', () => {
		const k = variantKit();
		const butter = createItem(k.db, {
			name: 'Butter',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		recordOpening(k.db, {
			itemId: butter,
			qtyBase: 1000,
			unitCostCents: 1,
			occurredAt: T0,
			userId: null
		});
		const ghee = createVariant(k.db, butter, { name: 'Ghee', unit: 'g', gives: 0.8 }).id;
		const id = saveRecipe(k.db, recipeDraft({ lines: [variantLine(ghee, '100', 'g')] }));
		make(k.db, id, { from: { kind: 'scratch', batches: 2 } });
		expect(onHand(k.db, butter)).toBeCloseTo(1000 - 250, 9);
	});

	it('a linked recipe made in the same save shares the parent', () => {
		const k = variantKit();
		const curd = saveRecipe(
			k.db,
			recipeDraft({
				name: 'Curd',
				stages: [stageDraft({ unit: 'batch' })],
				lines: [variantLine(k.yolk, '3', 'each')]
			})
		);
		const curdItem = getRecipe(k.db, curd)!.stages[0].outputItem!.id;
		const tart = saveRecipe(
			k.db,
			recipeDraft({
				name: 'Tart',
				stages: [
					stageDraft({ key: 'shell', name: 'Shell', stores: false }),
					stageDraft({ key: 'fill', name: 'Fill' })
				],
				lines: [
					variantLine(k.white, '6', 'each', { stage: 'shell' }),
					ingDraft(curdItem, { amount: '1', unit: 'batch', stage: 'fill' })
				]
			})
		);
		const plan = planSession(k.db, { recipeId: tart, from: { kind: 'scratch', batches: 1 } });
		const key = plan.linkChoices.find((c) => c.itemName === 'Curd')!.lineKey;
		make(k.db, tart, { links: { [key]: { kind: 'make' } } });
		expect(onHand(k.db, k.egg)).toBe(6);
	});

	it('a variant needing its yield is not deducted', () => {
		const k = variantKit();
		const id = saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.yolk, '3', 'each')] }));
		changeMeasure(k.db, k.egg, { dimension: 'mass' }, null, T0 + 1000);
		const before = onHand(k.db, k.egg);
		const r = make(k.db, id);
		expect(onHand(k.db, k.egg)).toBe(before);
		const line = sessionLines(k.db, r.sessionId).find((l) => l.variantName === 'Egg yolk')!;
		expect(line.qtyBase).toBeNull();
		expect(session(k.db, r.sessionId).costIncomplete).toBe(true);
	});

	it('re-costing keeps the shared amount', () => {
		const k = variantKit();
		const id = saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')] })
		);
		const r = make(k.db, id);
		// Dearer eggs bought before the make change what it cost.
		recordOpening(k.db, {
			itemId: k.egg,
			qtyBase: 12,
			unitCostCents: 90,
			occurredAt: AT - 60_000,
			userId: null
		});
		const each = avgCostAt(k.db, k.egg, AT);
		expect(each).toBeGreaterThan(30);
		expect(session(k.db, r.sessionId).costCents).toBeCloseTo(6 * each, 6);
	});
});

describe('make warnings', () => {
	it('Short on Egg counts the shared amount, at the make’s batches', () => {
		const k = variantKit({ eggs: 4 });
		const id = saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '2', 'each')] })
		);
		const plan = planSession(k.db, { recipeId: id, from: { kind: 'scratch', batches: 2 } });
		expect(sessionWarnings(k.db, plan)).toEqual(['Short on Egg: need 6 each, have 4 each']);
	});

	it('a variant needing its yield warns', () => {
		const k = variantKit();
		const id = saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.yolk, '3', 'each')] }));
		changeMeasure(k.db, k.egg, { dimension: 'mass' }, null, T0 + 1000);
		const plan = planSession(k.db, { recipeId: id, from: { kind: 'scratch', batches: 1 } });
		expect(sessionWarnings(k.db, plan)).toEqual(['Egg yolk: enter how much one Egg gives again']);
	});
});
