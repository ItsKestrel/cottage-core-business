import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import {
	items,
	lotMoves,
	lots,
	makeSessionLines,
	makeSessions,
	stockMovements,
	writeOffs
} from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import {
	recomputeItem,
	recordDerivedMovement,
	recordOpening
} from '../../src/lib/core/inventory/ledger';
import { saveRecipe } from '../../src/lib/core/recipes/recipes';
import {
	addStartingLot,
	NO_BATCH_SIZE,
	countLot,
	createLot,
	getLot,
	lotAmountText,
	lotHistory,
	moveLot,
	openLots,
	recomputeLot,
	returnKitLot,
	undoLotClose,
	useLot,
	writeOffLot
} from '../../src/lib/core/kitchen/lots';
import { insertSession, recipeDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);

let db: CoreDb;
let dough: string;
let flour: string;
let sessionId: string;

beforeEach(async () => {
	db = await openTestDb();
	dough = (
		await createItem(db, {
			name: 'Sugar cookie dough',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		})
	).id;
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
		qtyBase: 1000,
		unitCostCents: 0.5,
		occurredAt: T0 - DAY,
		userId: null
	});
	const recipeId = await saveRecipe(db, recipeDraft());
	sessionId = await insertSession(db, recipeId);
});

async function lot(over: Partial<Parameters<typeof createLot>[1]> = {}): Promise<string> {
	return await createLot(db, {
		itemId: dough,
		sessionId,
		madeBase: 1.5,
		basePerBatch: 1,
		unitLabel: 'batch',
		unitCostCents: 480,
		location: 'fridge',
		kit: false,
		occurredAt: T0,
		userId: null,
		...over
	});
}

async function fieldsOf(fn: () => unknown): Promise<Record<string, string>> {
	try {
		await fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	throw new Error('expected a ValidationError');
}

/** A kit lot of 1 batch made from 100 g flour at 0.4c/g, in the session's stop stage. */
async function kitLot(): Promise<{ id: string; lineId: string }> {
	await db
		.update(makeSessions)
		.set({ stopStageId: 'stage-prep' })
		.where(eq(makeSessions.id, sessionId))
		.run();
	const lineId = crypto.randomUUID();
	await db
		.insert(makeSessionLines)
		.values({
			id: lineId,
			sessionId,
			position: 0,
			kind: 'ingredient',
			stageId: 'stage-prep',
			itemId: flour,
			itemName: 'Flour',
			qty: 100,
			unit: 'g',
			qtyBase: 100,
			unitCostCents: 0.4,
			costCents: 40
		})
		.run();
	await recordDerivedMovement(db, {
		itemId: flour,
		type: 'make',
		qtyBase: -100,
		unitCostCents: 0.4,
		occurredAt: T0,
		createdBy: null,
		makeLineId: lineId
	});
	const id = await lot({ madeBase: 1, kit: true, unitCostCents: 40 });
	return { id, lineId };
}

describe('lotAmountText', () => {
	it('writes batches as fractions and pluralises batch and count labels', () => {
		expect(lotAmountText(1.5, 'batch')).toBe('1 1/2 batches');
		expect(lotAmountText(0.5, 'batch')).toBe('1/2 batch');
		expect(lotAmountText(1, 'batch')).toBe('1 batch');
		expect(lotAmountText(46, 'cookie')).toBe('46 cookies');
		expect(lotAmountText(1, 'cookie')).toBe('1 cookie');
		expect(lotAmountText(400, 'g')).toBe('400 g');
	});
});

describe('lots', () => {
	it("createLot adds on-hand and feeds the made item's average", async () => {
		const id = await lot();
		const item = (await getItem(db, dough))!;
		expect(item.onHandBase).toBeCloseTo(1.5);
		expect(item.avgCostCentsPerBase).toBeCloseTo(480);
		const view = (await getLot(db, id))!;
		expect(view).toMatchObject({
			itemId: dough,
			itemName: 'Sugar cookie dough',
			location: 'fridge',
			madeBase: 1.5,
			remainingBase: 1.5,
			amountText: '1 1/2 batches',
			status: 'open',
			sessionId,
			voided: false
		});
		expect(view.recipeId).not.toBeNull();
		expect((await openLots(db)).map((l) => l.id)).toEqual([id]);
	});

	it('partial use keeps the rest in the lot', async () => {
		const id = await lot();
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		const view = (await getLot(db, id))!;
		expect(view.remainingBase).toBeCloseTo(0.5);
		expect(view.status).toBe('open');
		expect(view.location).toBe('fridge');
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(0.5);
		await useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		expect((await getLot(db, id))!.status).toBe('closed');
		expect(await openLots(db)).toEqual([]);
		expect(
			(
				await fieldsOf(
					async () =>
						await useLot(db, { lotId: id, qtyBase: 0.1, occurredAt: T0 + DAY, userId: null })
				)
			).lot
		).toBe('This lot is no longer available');
	});

	it('refuses to take more than the lot holds', async () => {
		const id = await lot();
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		expect(
			(
				await fieldsOf(
					async () =>
						await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null })
				)
			).lot
		).toBe('Only 1/2 batch left in this lot');
	});

	it('lists open lots oldest first, filtered by item', async () => {
		const later = await lot({ occurredAt: T0 + DAY });
		const earlier = await lot();
		expect((await openLots(db)).map((l) => l.id)).toEqual([earlier, later]);
		expect(await openLots(db, { itemIds: [flour] })).toEqual([]);
	});

	it('move records from and to', async () => {
		const id = await lot();
		await moveLot(db, id, { to: 'freezer', occurredAt: T0 + DAY, userId: null });
		expect((await getLot(db, id))!.location).toBe('freezer');
		const moves = await db.select().from(lotMoves).where(eq(lotMoves.lotId, id)).all();
		expect(moves).toHaveLength(1);
		expect(moves[0]).toMatchObject({ fromLocation: 'fridge', toLocation: 'freezer' });
		const history = await lotHistory(db, id);
		expect(history.find((h) => h.kind === 'move')).toMatchObject({
			fromLocation: 'fridge',
			toLocation: 'freezer'
		});
	});

	it('count to zero closes the lot', async () => {
		const id = await lot();
		await countLot(db, id, { remainingBase: 1, occurredAt: T0 + DAY, userId: null });
		expect((await getLot(db, id))!.remainingBase).toBeCloseTo(1);
		await countLot(db, id, { remainingBase: 0, occurredAt: T0 + DAY, userId: null });
		const view = (await getLot(db, id))!;
		expect(view.remainingBase).toBeCloseTo(0);
		expect(view.status).toBe('closed');
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(0);
		const adjusts = (await lotHistory(db, id)).filter((h) => h.kind === 'adjust');
		expect(adjusts.map((a) => a.qtyBase)).toEqual([-0.5, -1]);
	});

	it('a count dated earlier leaves later use standing', async () => {
		const HOUR = 3_600_000;
		const id = await lot({ madeBase: 4 });
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + 4 * HOUR, userId: null });
		await countLot(db, id, { remainingBase: 3, occurredAt: T0 + HOUR, userId: null });
		expect((await getLot(db, id))!.remainingBase).toBeCloseTo(2);
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(2);
	});

	it("use entered late, dated before a count, doesn't change it", async () => {
		const HOUR = 3_600_000;
		const id = await lot({ madeBase: 4 });
		await countLot(db, id, { remainingBase: 2, occurredAt: T0 + 4 * HOUR, userId: null });
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + HOUR, userId: null });
		expect((await getLot(db, id))!.remainingBase).toBeCloseTo(2);
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(2);
		const adjust = (await lotHistory(db, id)).filter((h) => h.kind === 'adjust');
		expect(adjust.map((a) => a.qtyBase)).toEqual([-1]);
	});

	it('a count that matches holds against use entered late', async () => {
		const HOUR = 3_600_000;
		const id = await lot({ madeBase: 4 });
		await countLot(db, id, { remainingBase: 4, occurredAt: T0 + 4 * HOUR, userId: null });
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + HOUR, userId: null });
		expect((await getLot(db, id))!.remainingBase).toBeCloseTo(4);
	});

	it('toss writes off the remaining amount at cost', async () => {
		const id = await lot();
		await useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		await writeOffLot(db, id, {
			kind: 'tossed',
			reason: 'Dried out',
			occurredAt: T0 + DAY,
			userId: null
		});
		const view = (await getLot(db, id))!;
		expect(view.status).toBe('written_off');
		expect(view.remainingBase).toBeCloseTo(0);
		const wo = (await db.select().from(writeOffs).where(eq(writeOffs.lotId, id)).get())!;
		expect(wo).toMatchObject({ kind: 'tossed', subject: 'lot', reason: 'Dried out' });
		expect(wo.qty).toBeCloseTo(0.5);
		expect(wo.costCents).toBeCloseTo(240);
		expect(wo.retailCents).toBeNull();
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(0);
	});

	it("return puts a kit's ingredients back in proportion", async () => {
		const { id, lineId } = await kitLot();
		await useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		const before = (await getItem(db, flour))!.avgCostCentsPerBase;
		await returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null });
		const back = await db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'kit_return')))
			.all();
		expect(back).toHaveLength(1);
		expect(back[0]).toMatchObject({ makeLineId: lineId, lotId: id, unitCostCents: 0.4 });
		expect(back[0].qtyBase).toBeCloseTo(50);
		const f = (await getItem(db, flour))!;
		expect(f.onHandBase).toBeCloseTo(950);
		expect(f.avgCostCentsPerBase).toBeCloseTo(before);
		expect((await getLot(db, id))!.status).toBe('returned');
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(0);
	});

	it('refuses to return a lot that is not a kit', async () => {
		const id = await lot();
		expect(
			(
				await fieldsOf(
					async () => await returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null })
				)
			).lot
		).toBe('Only a prep kit can be returned');
	});

	it('refuses to return a kit with no prep record', async () => {
		const id = await lot({ kit: true, sessionId: null });
		expect(
			(
				await fieldsOf(
					async () => await returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null })
				)
			).lot
		).toBe('This kit has no prep record to return');
	});

	it('undo re-opens a returned kit and takes its ingredients back out', async () => {
		const { id } = await kitLot();
		await useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		await returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null });
		expect((await getItem(db, flour))!.onHandBase).toBeCloseTo(950);
		await undoLotClose(db, id, 'Mis-tap', T0 + 2 * DAY);
		const back = (await db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'kit_return')))
			.get())!;
		expect(back.voidedAt).not.toBeNull();
		expect((await getItem(db, flour))!.onHandBase).toBeCloseTo(900);
		const view = (await getLot(db, id))!;
		expect(view.status).toBe('open');
		expect(view.remainingBase).toBeCloseTo(0.5);
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(0.5);
	});

	it('a lot with no live rows closes with a real date', async () => {
		const id = await lot();
		await db
			.update(stockMovements)
			.set({ voidedAt: T0 + DAY, voidReason: 'session voided' })
			.where(eq(stockMovements.lotId, id))
			.run();
		await recomputeLot(db, id);
		const row = (await db.select().from(lots).where(eq(lots.id, id)).get())!;
		expect(row.status).toBe('closed');
		expect(Number.isFinite(row.closedAt)).toBe(true);
	});

	it('undo re-opens a tossed lot', async () => {
		const id = await lot();
		await writeOffLot(db, id, {
			kind: 'tossed',
			reason: 'Oops',
			occurredAt: T0 + DAY,
			userId: null
		});
		await undoLotClose(db, id, 'Mis-tap', T0 + 2 * DAY);
		const view = (await getLot(db, id))!;
		expect(view.status).toBe('open');
		expect(view.remainingBase).toBeCloseTo(1.5);
		expect((await getItem(db, dough))!.onHandBase).toBeCloseTo(1.5);
		const wo = (await db.select().from(writeOffs).where(eq(writeOffs.lotId, id)).get())!;
		expect(wo.voidedAt).not.toBeNull();
		expect(
			(await fieldsOf(async () => await undoLotClose(db, id, 'Again', T0 + 2 * DAY))).lot
		).toBe('Only a returned or tossed lot can be undone');
	});

	it('refuses dates before the lot was made', async () => {
		const id = await lot();
		const msg = "Can't be before the day it was made";
		const before = T0 - DAY;
		expect(
			(
				await fieldsOf(
					async () => await useLot(db, { lotId: id, qtyBase: 1, occurredAt: before, userId: null })
				)
			).occurredAt
		).toBe(msg);
		expect(
			(
				await fieldsOf(
					async () => await moveLot(db, id, { to: 'freezer', occurredAt: before, userId: null })
				)
			).occurredAt
		).toBe(msg);
		expect(
			(
				await fieldsOf(
					async () => await countLot(db, id, { remainingBase: 1, occurredAt: before, userId: null })
				)
			).occurredAt
		).toBe(msg);
		expect(
			(
				await fieldsOf(
					async () =>
						await writeOffLot(db, id, {
							kind: 'tossed',
							reason: 'x',
							occurredAt: before,
							userId: null
						})
				)
			).occurredAt
		).toBe(msg);
		const kit = (await kitLot()).id;
		expect(
			(
				await fieldsOf(
					async () => await returnKitLot(db, kit, { occurredAt: before, userId: null })
				)
			).occurredAt
		).toBe(msg);
	});

	it("a made item's average stays consistent after its unit changes", async () => {
		const a = await lot({ madeBase: 1 });
		const b = await lot({ madeBase: 1, occurredAt: T0 + DAY });
		await useLot(db, { lotId: a, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		await useLot(db, { lotId: b, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		expect((await getItem(db, dough))!.avgCostCentsPerBase).toBeCloseTo(480);
		await db
			.update(items)
			.set({ dimension: 'count', displayUnit: 'each', basePerBatch: 48, countLabel: 'cookie' })
			.where(eq(items.id, dough))
			.run();
		await recomputeItem(db, dough);
		expect((await getItem(db, dough))!.avgCostCentsPerBase).toBeCloseTo(10);
		// A new lot in the new unit (480c a batch = 10c a cookie) keeps the same average.
		await lot({ madeBase: 48, basePerBatch: 48, unitLabel: 'cookie', unitCostCents: 10 });
		expect((await getItem(db, dough))!.avgCostCentsPerBase).toBeCloseTo(10);
	});

	it('a made item with no batch factor keeps its lot costs as recorded', async () => {
		await db
			.update(items)
			.set({ dimension: 'count', displayUnit: 'each', basePerBatch: null, countLabel: 'cookie' })
			.where(eq(items.id, dough))
			.run();
		await lot({ madeBase: 48, basePerBatch: 48, unitLabel: 'cookie', unitCostCents: 10 });
		expect((await getItem(db, dough))!.avgCostCentsPerBase).toBeCloseTo(10);
	});
});

describe('addStartingLot', () => {
	const cookies = async (basePerBatch: number | null = 24) =>
		(
			await createItem(db, {
				name: 'Shortbread',
				kind: 'made',
				dimension: 'count',
				displayUnit: 'each',
				basePerBatch,
				countLabel: 'cookie'
			})
		).id;
	const lotRows = async (itemId: string) =>
		await db.select().from(lots).where(eq(lots.itemId, itemId)).all();

	it('a starting lot is an open lot with no session', async () => {
		const id = await cookies();
		const lotId = await addStartingLot(db, {
			itemId: id,
			amountBase: 12,
			location: 'freezer',
			occurredAt: T0,
			costCents: 600,
			userId: null
		});
		const lot = (await db.select().from(lots).where(eq(lots.id, lotId)).get())!;
		expect(lot).toMatchObject({
			sessionId: null,
			status: 'open',
			location: 'freezer',
			madeBase: 12,
			remainingBase: 12,
			unitCostCents: 50,
			unitLabel: 'cookie',
			basePerBatch: 24
		});
		expect((await getItem(db, id))!.onHandBase).toBe(12);
		const moves = await db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.lotId, lotId))
			.all();
		expect(moves.map((m) => [m.type, m.qtyBase, m.unitCostCents])).toEqual([['lot_in', 12, 50]]);
	});

	it('a blank cost makes a lot with unknown cost', async () => {
		const lotId = await addStartingLot(db, {
			itemId: await cookies(),
			amountBase: 6,
			location: 'fridge',
			occurredAt: T0,
			costCents: null,
			userId: null
		});
		expect(
			(await db.select().from(lots).where(eq(lots.id, lotId)).get())!.unitCostCents
		).toBeNull();
	});

	it("a made item with no batch size can't take a starting lot", async () => {
		const id = await cookies(null);
		await expect(
			addStartingLot(db, {
				itemId: id,
				amountBase: 6,
				location: 'fridge',
				occurredAt: T0,
				costCents: null,
				userId: null
			})
		).rejects.toThrow(NO_BATCH_SIZE);
		expect(await lotRows(id)).toHaveLength(0);
	});

	it("a bought item can't take a starting lot", async () => {
		await expect(
			addStartingLot(db, {
				itemId: flour,
				amountBase: 6,
				location: 'fridge',
				occurredAt: T0,
				costCents: null,
				userId: null
			})
		).rejects.toThrow('Only made items take a starting lot');
	});
});
