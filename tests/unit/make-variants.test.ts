import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { CoreDb } from '../../src/lib/core/db/types';
import { makeSessionLines, makeSessions } from '../../src/lib/core/db/schema';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { avgCostAt, recordOpening } from '../../src/lib/core/inventory/ledger';
import { changeMeasure } from '../../src/lib/core/inventory/measure';
import { createVariant } from '../../src/lib/core/inventory/variants';
import { planSession, saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { sessionWarnings } from '../../src/lib/core/kitchen/make-view';
import { recipeOutline } from '../../src/lib/core/recipes/outline';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { T0, variantKit, variantLine } from './variant-fixtures';

const AT = T0 + 3_600_000;

async function make(db: CoreDb, recipeId: string, over: Partial<SaveInput> = {}) {
	return await saveSession(db, {
		recipeId,
		stopStageId: (await getRecipe(db, recipeId))!.stages.at(-1)!.id,
		from: { kind: 'scratch', batches: 1 },
		count: 12,
		location: 'fridge',
		links: {},
		occurredAt: AT,
		userId: null,
		...over
	} as SaveInput);
}

const onHand = async (db: CoreDb, id: string) => (await getItem(db, id))!.onHandBase;
const session = async (db: CoreDb, id: string) =>
	(await db.select().from(makeSessions).where(eq(makeSessions.id, id)).get())!;
const sessionLines = async (db: CoreDb, id: string) =>
	await db.select().from(makeSessionLines).where(eq(makeSessionLines.sessionId, id)).all();

describe('the outline', () => {
	it('shows a variant line in its own unit, needing its parent', async () => {
		const k = await variantKit();
		const id = await saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.zest, '2', 'tbsp')] })
		);
		const lines = (await recipeOutline(k.db, id, 2))!.blocks[0].lines;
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
	it('yolks and whites take the eggs once', async () => {
		const k = await variantKit();
		const id = await saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')] })
		);
		const r = await make(k.db, id);
		expect(await onHand(k.db, k.egg)).toBe(6);
		expect((await session(k.db, r.sessionId)).costCents).toBeCloseTo(180, 9);
		const lines = (await sessionLines(k.db, r.sessionId)).filter((l) => l.kind === 'ingredient');
		expect(lines.map((l) => [l.itemId, l.itemName, l.variantName, l.qty, l.qtyBase])).toEqual([
			[k.egg, 'Egg', 'Egg yolk', 3, 3],
			[k.egg, 'Egg', 'Egg white', 6, 3]
		]);
		expect(lines[0].variantId).toBe(k.yolk);
	});

	it('a line that takes none of its parent moves no stock', async () => {
		const k = await variantKit();
		const id = await saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.white, '6', 'each'), variantLine(k.yolk, '3', 'each')] })
		);
		const r = await make(k.db, id);
		expect(await onHand(k.db, k.egg)).toBe(6);
		const yolks = (await sessionLines(k.db, r.sessionId)).find(
			(l) => l.variantName === 'Egg yolk'
		)!;
		expect(yolks).toMatchObject({ qty: 3, qtyBase: 0, costCents: 0 });
	});

	it('direct use in another stage is added on top', async () => {
		const k = await variantKit();
		const id = await saveRecipe(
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
		await make(k.db, id);
		expect(await onHand(k.db, k.lemon)).toBe(6 - 2);
	});

	it('count parents round up after scaling', async () => {
		const k = await variantKit();
		// ⅔ lemon of zest a batch.
		const id = await saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.zest, '2', 'tsp')] }));
		await make(k.db, id, { from: { kind: 'scratch', batches: 2 } });
		expect(await onHand(k.db, k.lemon)).toBe(6 - 2);
	});

	it('a mass parent is not rounded', async () => {
		const k = await variantKit();
		const butter = (
			await createItem(k.db, {
				name: 'Butter',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		await recordOpening(k.db, {
			itemId: butter,
			qtyBase: 1000,
			unitCostCents: 1,
			occurredAt: T0,
			userId: null
		});
		const ghee = (await createVariant(k.db, butter, { name: 'Ghee', unit: 'g', gives: 0.8 })).id;
		const id = await saveRecipe(k.db, recipeDraft({ lines: [variantLine(ghee, '100', 'g')] }));
		await make(k.db, id, { from: { kind: 'scratch', batches: 2 } });
		expect(await onHand(k.db, butter)).toBeCloseTo(1000 - 250, 9);
	});

	it('a linked recipe made in the same save shares the parent', async () => {
		const k = await variantKit();
		const curd = await saveRecipe(
			k.db,
			recipeDraft({
				name: 'Curd',
				stages: [stageDraft({ unit: 'batch' })],
				lines: [variantLine(k.yolk, '3', 'each')]
			})
		);
		const curdItem = (await getRecipe(k.db, curd))!.stages[0].outputItem!.id;
		const tart = await saveRecipe(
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
		const plan = await planSession(k.db, { recipeId: tart, from: { kind: 'scratch', batches: 1 } });
		const key = plan.linkChoices.find((c) => c.itemName === 'Curd')!.lineKey;
		await make(k.db, tart, { links: { [key]: { kind: 'make' } } });
		expect(await onHand(k.db, k.egg)).toBe(6);
	});

	it('a variant needing its yield is not deducted', async () => {
		const k = await variantKit();
		const id = await saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.yolk, '3', 'each')] }));
		await changeMeasure(k.db, k.egg, { dimension: 'mass' }, null, T0 + 1000);
		const before = await onHand(k.db, k.egg);
		const r = await make(k.db, id);
		expect(await onHand(k.db, k.egg)).toBe(before);
		const line = (await sessionLines(k.db, r.sessionId)).find((l) => l.variantName === 'Egg yolk')!;
		expect(line.qtyBase).toBeNull();
		expect((await session(k.db, r.sessionId)).costIncomplete).toBe(true);
	});

	it('re-costing keeps the shared amount', async () => {
		const k = await variantKit();
		const id = await saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')] })
		);
		const r = await make(k.db, id);
		// Dearer eggs bought before the make change what it cost.
		await recordOpening(k.db, {
			itemId: k.egg,
			qtyBase: 12,
			unitCostCents: 90,
			occurredAt: AT - 60_000,
			userId: null
		});
		const each = await avgCostAt(k.db, k.egg, AT);
		expect(each).toBeGreaterThan(30);
		expect((await session(k.db, r.sessionId)).costCents).toBeCloseTo(6 * each, 6);
	});
});

describe('make warnings', () => {
	it('Short on Egg counts the shared amount, at the make’s batches', async () => {
		const k = await variantKit({ eggs: 4 });
		const id = await saveRecipe(
			k.db,
			recipeDraft({ lines: [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '2', 'each')] })
		);
		const plan = await planSession(k.db, { recipeId: id, from: { kind: 'scratch', batches: 2 } });
		expect(await sessionWarnings(k.db, plan)).toEqual(['Short on Egg: need 6 each, have 4 each']);
	});

	it('a variant needing its yield warns', async () => {
		const k = await variantKit();
		const id = await saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.yolk, '3', 'each')] }));
		await changeMeasure(k.db, k.egg, { dimension: 'mass' }, null, T0 + 1000);
		const plan = await planSession(k.db, { recipeId: id, from: { kind: 'scratch', batches: 1 } });
		expect(await sessionWarnings(k.db, plan)).toEqual([
			'Egg yolk: enter how much one Egg gives again'
		]);
	});
});
