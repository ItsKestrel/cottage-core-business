import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { recipeLines } from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { archiveItem } from '../../src/lib/server/inventory/items';
import { changeMeasure } from '../../src/lib/server/inventory/measure';
import { archiveVariant } from '../../src/lib/server/inventory/variants';
import { editorData } from '../../src/lib/server/recipes/editor';
import { rollUp } from '../../src/lib/server/recipes/links';
import { getRecipe, saveRecipe, toDraft } from '../../src/lib/server/recipes/recipes';
import { recipeWarnings, type WarningLine } from '../../src/lib/recipe-cost';
import { ingDraft, recipeDraft } from './recipe-fixtures';
import { T0, recipeOf, variantKit, variantLine } from './variant-fixtures';

describe('recipe cost', () => {
	it('a recipe costs the whole lemon', () => {
		const k = variantKit();
		const id = recipeOf(k.db, [
			variantLine(k.zest, '1', 'tbsp'),
			variantLine(k.juice, '1', 'tbsp')
		]);
		const r = getRecipe(k.db, id)!;
		expect(r.cost.batchCents).toBeCloseTo(60, 9);
		expect(r.cost.lineCents).toEqual([60, 0]);
		expect(r.cost.missingCost).toBe(false);
	});

	it('yolks and whites share eggs', () => {
		const k = variantKit();
		const lines = [variantLine(k.yolk, '3', 'each'), variantLine(k.white, '6', 'each')];
		expect(getRecipe(k.db, recipeOf(k.db, lines))!.cost.batchCents).toBeCloseTo(180, 9);
		const withEggs = [...lines, ingDraft(k.egg, { amount: '2', unit: 'each' })];
		expect(getRecipe(k.db, recipeOf(k.db, withEggs, 'Flan'))!.cost.batchCents).toBeCloseTo(240, 9);
	});

	it('a per-item variant line scales before sharing', () => {
		const k = variantKit();
		const id = recipeOf(k.db, [
			variantLine(k.yolk, '1', 'each'),
			variantLine(k.white, '3', 'each')
		]);
		const rows = k.db.select().from(recipeLines).where(eq(recipeLines.recipeId, id)).all();
		// 0.25 yolk per item at 12 a batch is 3 yolks.
		const perItem = rows.map((r) =>
			r.variantId === k.yolk ? { ...r, qty: 0.25, per: 'item' as const } : r
		);
		expect(rollUp(k.db, perItem, 12).cost.batchCents).toBeCloseTo(90, 9);
	});

	it('a variant needing its yield again leaves the cost incomplete', () => {
		const k = variantKit();
		const id = recipeOf(k.db, [variantLine(k.yolk, '3', 'each')]);
		changeMeasure(k.db, k.egg, { dimension: 'mass' }, null, T0 + 1000);
		const r = getRecipe(k.db, id)!;
		expect(r.cost.missingCost).toBe(true);
		expect(r.warnings).toContainEqual({
			kind: 'conversion',
			itemId: k.egg,
			message: 'Egg yolk: enter how much one Egg gives again'
		});
	});

	it('an archived variant keeps costing', () => {
		const k = variantKit();
		const id = recipeOf(k.db, [variantLine(k.yolk, '3', 'each')]);
		archiveVariant(k.db, k.yolk);
		archiveItem(k.db, k.egg);
		expect(getRecipe(k.db, id)!.cost.batchCents).toBeCloseTo(90, 9);
	});
});

describe('recipe warnings', () => {
	it('Short on Egg counts the shared amount', () => {
		const k = variantKit({ eggs: 4 });
		const id = recipeOf(k.db, [
			variantLine(k.yolk, '3', 'each'),
			variantLine(k.white, '6', 'each')
		]);
		expect(getRecipe(k.db, id)!.warnings).toContainEqual({
			kind: 'short',
			itemId: k.egg,
			message: 'Short on Egg: need 6 each, have 4 each'
		});
	});

	it('a count parent rounds up across batches', () => {
		const units = {
			dimension: 'count',
			gramsPerMl: null,
			gramsPerEach: null,
			basePerBatch: null
		} as const;
		const line = (parentBase: number): WarningLine => ({
			kind: 'ingredient',
			itemId: 'lemon',
			itemName: 'Lemon',
			// A variant line's own amount (5 tbsp of zest, say) never counts as lemons.
			qty: 5,
			unit: 'each',
			per: 'batch',
			units,
			onHandBase: 1,
			variant: { name: 'Lemon zest', parentBase, countParent: true }
		});
		// ⅔ lemon a batch, 2 batches: 2 lemons, 1 on hand.
		expect(recipeWarnings([line(2 / 3)], 12, 2)).toEqual([
			{ kind: 'short', itemId: 'lemon', message: 'Short on Lemon: need 2 each, have 1 each' }
		]);
	});
});

describe('saving', () => {
	it('a recipe line can use a variant', () => {
		const k = variantKit();
		const id = recipeOf(k.db, [variantLine(k.zest, '2', 'tsp')]);
		const row = k.db.select().from(recipeLines).where(eq(recipeLines.recipeId, id)).get()!;
		expect(row).toMatchObject({ itemId: k.lemon, variantId: k.zest, qty: 2, unit: 'tsp' });
		const draft = toDraft(getRecipe(k.db, id)!);
		expect(draft.lines[0]).toMatchObject({ itemId: `variant:${k.zest}`, amount: '2', unit: 'tsp' });
		// Saving the draft again keeps it.
		saveRecipe(k.db, draft, id);
		expect(
			k.db.select().from(recipeLines).where(eq(recipeLines.recipeId, id)).get()!.variantId
		).toBe(k.zest);
	});

	it('a variant line needs a unit of its own measure', () => {
		const k = variantKit();
		try {
			saveRecipe(k.db, recipeDraft({ lines: [variantLine(k.zest, '5', 'g')] }));
			expect.unreachable();
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields['lines.0.unit']).toBe(
				'Pick a volume unit for Lemon zest'
			);
		}
	});

	it('an unknown variant is refused', () => {
		const k = variantKit();
		try {
			saveRecipe(k.db, recipeDraft({ lines: [variantLine('nope', '1', 'each')] }));
			expect.unreachable();
		} catch (e) {
			expect((e as ValidationError).fields['lines.0.item']).toBe('Choose an item');
		}
	});
});

describe('the editor', () => {
	it('the editor offers variants as from their parent', () => {
		const k = variantKit();
		const yolk = editorData(k.db).items.find((i) => i.id === `variant:${k.yolk}`);
		expect(yolk).toMatchObject({
			name: 'Egg yolk',
			from: 'Egg',
			kind: 'ingredient',
			displayUnit: 'each',
			unitOptions: [
				{ id: 'each', label: 'each' },
				{ id: 'dozen', label: 'dozen' }
			],
			archived: false,
			variantOf: {
				parentId: k.egg,
				parentName: 'Egg',
				yieldBase: 1,
				countParent: true,
				needsYield: false,
				centsPerBase: 30,
				hasCost: true,
				onHandBase: 12,
				displayUnit: 'each'
			}
		});
	});

	it('an archived variant is offered only to a recipe using it', () => {
		const k = variantKit();
		archiveVariant(k.db, k.white);
		const ids = (lines: ReturnType<typeof variantLine>[]) =>
			editorData(k.db, recipeDraft({ lines })).items.map((i) => i.id);
		expect(ids([])).not.toContain(`variant:${k.white}`);
		expect(ids([variantLine(k.white, '1', 'each')])).toContain(`variant:${k.white}`);
	});
});
