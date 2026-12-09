import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { packLines, productMovements, stockMovements } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { getLot } from '../../src/lib/core/kitchen/lots';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { recomputeProduct, stockByProduct } from '../../src/lib/core/products/stock';
import {
	getPack,
	listPacks,
	packOptions,
	packPreview,
	recordPack,
	voidPack
} from '../../src/lib/core/products/packing';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);

let db: CoreDb;
let flour: string;
let box: string;
let recipe: string;
let cookie: string;
let dozen: string;

async function message(fn: () => unknown): Promise<string> {
	try {
		await fn();
	} catch (e) {
		if (e instanceof ValidationError) return Object.values(e.fields)[0] ?? e.message;
		throw e;
	}
	throw new Error('expected a ValidationError');
}

const stageOf = async (id: string, name: string) =>
	(await getRecipe(db, id))!.stages.find((s) => s.name === name)!;

async function bake(count: number, at = T0) {
	return await saveSession(db, {
		recipeId: recipe,
		stopStageId: (await stageOf(recipe, 'Bake')).id,
		from: { kind: 'scratch', batches: 1 },
		count,
		location: 'pantry',
		links: {},
		occurredAt: at,
		userId: null
	} as SaveInput);
}

const line = (kind: 'content' | 'packaging', itemId: string, amount: string, unit = 'each') => ({
	key: 'k' + Math.random(),
	kind,
	itemId,
	amount,
	unit
});

const onHand = async (id: string) => (await getItem(db, id))!.onHandBase;
const stock = async () => (await stockByProduct(db)).get(dozen)!;

beforeEach(async () => {
	db = await openTestDb();
	flour = (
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
		occurredAt: T0 - DAY,
		userId: null
	});
	box = (
		await createItem(db, {
			name: 'Kraft box',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await recordOpening(db, {
		itemId: box,
		qtyBase: 10,
		unitCostCents: 50,
		occurredAt: T0 - DAY,
		userId: null
	});
	// 600 g of flour per batch of 12 cookies: 50 cents a cookie at 12, 60 at 10.
	recipe = await saveRecipe(
		db,
		recipeDraft({
			name: 'Chocolate chip',
			yieldCount: '12',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
	cookie = (await stageOf(recipe, 'Bake')).outputItem!.id;
	dozen = (
		await createProduct(db, {
			name: 'Half dozen',
			priceCents: 1200,
			taxable: false,
			forSale: true
		})
	).id;
	await saveProductLines(db, dozen, [line('content', cookie, '6'), line('packaging', box, '1')]);
});

describe('recordPack', () => {
	it('packs oldest lots first', async () => {
		const first = (await bake(10, T0)).lotIds[0];
		const second = (await bake(12, T0 + DAY)).lotIds[0];
		const { packId, warnings } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'fresh',
			occurredAt: T0 + 2 * DAY,
			userId: null
		});
		expect(warnings).toEqual([]);
		expect((await getLot(db, first))!.remainingBase).toBe(0);
		expect((await getLot(db, first))!.status).toBe('closed');
		expect((await getLot(db, second))!.remainingBase).toBe(10);
		const lines = (await getPack(db, packId))!.lines.filter((l) => l.kind === 'content');
		expect(lines.map((l) => [l.lotId, l.qtyBase])).toEqual([
			[first, 10],
			[second, 2]
		]);
		const uses = await db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.type, 'lot_use'), isNull(stockMovements.voidedAt)))
			.all();
		expect(uses).toHaveLength(2);
		expect(uses.every((u) => u.packLineId !== null)).toBe(true);
	});

	it('edited takes override the scaled amounts and warn on a mismatch', async () => {
		const lot = (await bake(12)).lotIds[0];
		const { warnings } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			takes: { [cookie]: 11 },
			location: 'fresh',
			occurredAt: T0 + DAY,
			userId: null
		});
		expect(warnings).toEqual(['11 items for 2 packs - expected 12']);
		expect((await getLot(db, lot))!.remainingBase).toBe(1);
		expect((await stock()).fresh).toBe(2);
	});

	it('pack cost is lot cost plus packaging, per pack', async () => {
		await bake(10, T0); // 60 c a cookie
		await bake(12, T0 + DAY); // 50 c a cookie
		const { packId } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'fresh',
			occurredAt: T0 + 2 * DAY,
			userId: null
		});
		const pack = (await getPack(db, packId))!;
		// 10 x 60 + 2 x 50 + 2 boxes x 50 = 800.
		expect(pack.costCents).toBeCloseTo(800, 6);
		expect(pack.perPackCents).toBeCloseTo(400, 6);
		expect(pack.costIncomplete).toBe(false);
		const boxLine = pack.lines.find((l) => l.kind === 'packaging')!;
		expect(boxLine).toMatchObject({ itemId: box, qtyBase: 2, unitCostCents: 50, costCents: 100 });
		expect(await onHand(box)).toBe(8);
		const move = (await db
			.select()
			.from(productMovements)
			.where(eq(productMovements.packId, packId))
			.get())!;
		expect(move.type).toBe('pack');
		expect(move.unitCostCents).toBeCloseTo(400, 6);
	});

	it('product stock goes up fresh or frozen', async () => {
		await bake(12);
		await recordPack(db, {
			productId: dozen,
			packs: 1,
			location: 'fresh',
			occurredAt: T0 + DAY,
			userId: null
		});
		await recordPack(db, {
			productId: dozen,
			packs: 1,
			location: 'frozen',
			occurredAt: T0 + DAY,
			userId: null
		});
		expect(await stock()).toMatchObject({ fresh: 1, frozen: 1 });
		expect((await listPacks(db)).map((p) => p.location)).toEqual(['frozen', 'fresh']);
	});

	it('refuses to take more than on hand', async () => {
		const lot = (await bake(10)).lotIds[0];
		const input = {
			productId: dozen,
			packs: 2,
			location: 'fresh' as const,
			occurredAt: T0 + DAY,
			userId: null
		};
		expect(await message(() => recordPack(db, input))).toBe(
			'Only 10 cookies Chocolate chip on hand'
		);
		expect(await message(() => recordPack(db, { ...input, packs: 0 }))).toBe(
			'Packs must be a whole number of 1 or more'
		);
		expect(await message(() => recordPack(db, { ...input, packs: 1.5 }))).toBe(
			'Packs must be a whole number of 1 or more'
		);
		expect((await getLot(db, lot))!.remainingBase).toBe(10);
		expect(await listPacks(db)).toEqual([]);
		expect(await onHand(box)).toBe(10);
	});

	it('refuses a pack dated before the lot was made', async () => {
		await bake(12, T0 + DAY);
		expect(
			await message(() =>
				recordPack(db, {
					productId: dozen,
					packs: 1,
					location: 'fresh',
					occurredAt: T0,
					userId: null
				})
			)
		).toBe("Can't be before the day it was made");
	});

	it('warns when packaging goes below zero, but packs', async () => {
		await bake(12);
		await saveProductLines(db, dozen, [line('content', cookie, '6'), line('packaging', box, '6')]);
		const { warnings } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'fresh',
			occurredAt: T0 + DAY,
			userId: null
		});
		expect(warnings).toEqual(['Kraft box is below zero: -2 each']);
		expect(await onHand(box)).toBe(-2);
		expect((await stock()).fresh).toBe(2);
	});

	it('keeps a same-day pack, its packaging and its stock just after the latest lot used', async () => {
		await bake(6, T0);
		await bake(6, T0 + 3_600_000);
		const { packId } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'fresh',
			// Backdated to the same day: noon, before the second lot was made.
			occurredAt: T0,
			userId: null
		});
		const at = T0 + 3_600_000 + 1;
		expect((await getPack(db, packId))!.occurredAt).toBe(at);
		const rows = await db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.type, 'pack'), isNull(stockMovements.voidedAt)))
			.all();
		expect(rows.map((r) => r.occurredAt)).toEqual([at]);
		const moves = await db
			.select()
			.from(productMovements)
			.where(eq(productMovements.packId, packId))
			.all();
		expect(moves.map((m) => m.occurredAt)).toEqual([at]);
	});
});

describe('voidPack', () => {
	it('void restores the lots and packaging', async () => {
		const lot = (await bake(12)).lotIds[0];
		const { packId } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'frozen',
			occurredAt: T0 + DAY,
			userId: null
		});
		expect((await getLot(db, lot))!.status).toBe('closed');
		await voidPack(db, packId, 'Miscounted', T0 + 2 * DAY);
		expect(await getLot(db, lot)).toMatchObject({ remainingBase: 12, status: 'open' });
		expect(await onHand(box)).toBe(10);
		expect(await onHand(cookie)).toBe(12);
		expect(await stock()).toMatchObject({ fresh: 0, frozen: 0 });
		expect(await getPack(db, packId)).toMatchObject({ voided: true, voidReason: 'Miscounted' });
		expect(
			await db
				.select()
				.from(stockMovements)
				.innerJoin(packLines, eq(packLines.id, stockMovements.packLineId))
				.where(and(eq(packLines.packId, packId), isNull(stockMovements.voidedAt)))
				.all()
		).toEqual([]);
		expect(await message(() => voidPack(db, packId, 'again', T0 + 3 * DAY))).toBe(
			'This pack is already voided'
		);
		expect(await message(() => voidPack(db, packId, ' ', T0 + 3 * DAY))).toBe(
			'Give a reason for voiding'
		);
	});

	it('refuses once some of the packs have left stock', async () => {
		await bake(12);
		const { packId } = await recordPack(db, {
			productId: dozen,
			packs: 2,
			location: 'fresh',
			occurredAt: T0 + DAY,
			userId: null
		});
		// Stand-in for a sale (Stage 6): one pack leaves stock.
		await db
			.insert(productMovements)
			.values({
				id: crypto.randomUUID(),
				productId: dozen,
				type: 'opening',
				freshDelta: -1,
				frozenDelta: 0,
				unitCostCents: null,
				occurredAt: T0 + DAY + 1,
				createdAt: Date.now() + 1000
			})
			.run();
		await recomputeProduct(db, dozen);
		expect(await message(() => voidPack(db, packId, 'Oops', T0 + 2 * DAY))).toBe(
			'Some of these packs have already left stock'
		);
	});

	it('refuses to void a session whose lot was packed until the pack is voided', async () => {
		const session = await bake(12);
		const { packId } = await recordPack(db, {
			productId: dozen,
			packs: 1,
			location: 'fresh',
			occurredAt: T0 + DAY,
			userId: null
		});
		expect(await message(() => voidSession(db, session.sessionId, 'Wrong', T0 + 2 * DAY))).toBe(
			'Void the pack that used this first'
		);
		await voidPack(db, packId, 'Wrong', T0 + 2 * DAY);
		await voidSession(db, session.sessionId, 'Wrong', T0 + 2 * DAY);
		expect((await getLot(db, session.lotIds[0]))!.voided).toBe(true);
		expect(await onHand(flour)).toBe(10000);
	});
});

describe('packOptions and packPreview', () => {
	it('packOptions lists a take & bake product whose contents are dough balls', async () => {
		const tb = await saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar',
				yieldCount: '12',
				stages: [
					stageDraft({ key: 'balls', name: 'Dough balls', unit: 'count', countLabel: 'ball' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
				],
				lines: [ingDraft(flour, { amount: '600', stage: 'balls' })]
			})
		);
		const balls = (await stageOf(tb, 'Dough balls')).outputItem!.id;
		const takeBake = (
			await createProduct(db, {
				name: 'Take & bake',
				priceCents: 900,
				taxable: false,
				forSale: true
			})
		).id;
		await saveProductLines(db, takeBake, [line('content', balls, '6')]);
		await saveSession(db, {
			recipeId: tb,
			stopStageId: (await stageOf(tb, 'Dough balls')).id,
			from: { kind: 'scratch', batches: 1 },
			count: 12,
			location: 'freezer',
			links: {},
			occurredAt: T0,
			userId: null
		} as SaveInput);
		await bake(4);
		const opts = await packOptions(db);
		expect(opts.ready.map((r) => [r.itemName, r.amountText])).toEqual(
			expect.arrayContaining([
				['Chocolate chip', '4 cookies'],
				['Sugar - Dough balls', '12 balls']
			])
		);
		expect(opts.ready).toHaveLength(2);
		expect(opts.products).toEqual([
			{ productId: takeBake, name: 'Take & bake', upTo: 2 },
			{ productId: dozen, name: 'Half dozen', upTo: 0 }
		]);
		expect(JSON.stringify(opts)).not.toMatch(/cost|cents/i);
	});

	it('packPreview scales the contents with before and after', async () => {
		await bake(12);
		const p = await packPreview(db, dozen, 2);
		expect(p.takes).toEqual([
			{
				itemId: cookie,
				itemName: 'Chocolate chip',
				qtyBase: 12,
				beforeBase: 12,
				afterBase: 0,
				amountText: '12 cookies',
				unitLabel: 'cookie',
				known: true
			}
		]);
		expect(p.packaging).toEqual([
			{ itemName: 'Kraft box', amountText: '2 each', qty: 2, unitLabel: 'each' }
		]);
		expect(p.totalItems).toBe(12);
		expect(p.expectedItems).toBe(12);
	});

	it('packPreview flags a content line it cannot convert, and recordPack needs its amount', async () => {
		await bake(12);
		await saveProductLines(db, dozen, [line('content', cookie, '100', 'g')]);
		const p = await packPreview(db, dozen, 2);
		expect(p.takes[0]).toMatchObject({ qtyBase: 0, known: false, amountText: '0 cookies' });
		expect(p.expectedItems).toBe(0);
		const pack = async (takes?: Record<string, number>) =>
			await recordPack(db, {
				productId: dozen,
				packs: 2,
				takes,
				location: 'fresh',
				occurredAt: T0 + DAY,
				userId: null
			});
		expect(await message(() => pack())).toBe('Enter how much Chocolate chip to take');
		expect((await pack({ [cookie]: 12 })).warnings).toEqual([]);
	});
});
