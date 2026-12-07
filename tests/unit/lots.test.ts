import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	items,
	lotMoves,
	lots,
	makeSessionLines,
	makeSessions,
	stockMovements,
	writeOffs
} from '../../src/lib/server/db/schema';
import { ValidationError } from '../../src/lib/server/errors';
import { createItem, getItem } from '../../src/lib/server/inventory/items';
import {
	recomputeItem,
	recordDerivedMovement,
	recordOpening
} from '../../src/lib/server/inventory/ledger';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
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
} from '../../src/lib/server/kitchen/lots';
import { insertSession, recipeDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);

let db: AppDb;
let dough: string;
let flour: string;
let sessionId: string;

beforeEach(() => {
	db = openDb(':memory:');
	dough = createItem(db, {
		name: 'Sugar cookie dough',
		kind: 'made',
		dimension: 'batch',
		displayUnit: 'batch'
	}).id;
	flour = createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'g'
	}).id;
	recordOpening(db, {
		itemId: flour,
		qtyBase: 1000,
		unitCostCents: 0.5,
		occurredAt: T0 - DAY,
		userId: null
	});
	const recipeId = saveRecipe(db, recipeDraft());
	sessionId = insertSession(db, recipeId);
});

function lot(over: Partial<Parameters<typeof createLot>[1]> = {}): string {
	return createLot(db, {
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

function fieldsOf(fn: () => unknown): Record<string, string> {
	try {
		fn();
	} catch (e) {
		expect(e).toBeInstanceOf(ValidationError);
		return (e as ValidationError).fields;
	}
	throw new Error('expected a ValidationError');
}

/** A kit lot of 1 batch made from 100 g flour at 0.4c/g, in the session's stop stage. */
function kitLot(): { id: string; lineId: string } {
	db.update(makeSessions)
		.set({ stopStageId: 'stage-prep' })
		.where(eq(makeSessions.id, sessionId))
		.run();
	const lineId = crypto.randomUUID();
	db.insert(makeSessionLines)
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
	recordDerivedMovement(db, {
		itemId: flour,
		type: 'make',
		qtyBase: -100,
		unitCostCents: 0.4,
		occurredAt: T0,
		createdBy: null,
		makeLineId: lineId
	});
	const id = lot({ madeBase: 1, kit: true, unitCostCents: 40 });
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
	it("createLot adds on-hand and feeds the made item's average", () => {
		const id = lot();
		const item = getItem(db, dough)!;
		expect(item.onHandBase).toBeCloseTo(1.5);
		expect(item.avgCostCentsPerBase).toBeCloseTo(480);
		const view = getLot(db, id)!;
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
		expect(openLots(db).map((l) => l.id)).toEqual([id]);
	});

	it('partial use keeps the rest in the lot', () => {
		const id = lot();
		useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		const view = getLot(db, id)!;
		expect(view.remainingBase).toBeCloseTo(0.5);
		expect(view.status).toBe('open');
		expect(view.location).toBe('fridge');
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(0.5);
		useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		expect(getLot(db, id)!.status).toBe('closed');
		expect(openLots(db)).toEqual([]);
		expect(
			fieldsOf(() => useLot(db, { lotId: id, qtyBase: 0.1, occurredAt: T0 + DAY, userId: null }))
				.lot
		).toBe('This lot is no longer available');
	});

	it('refuses to take more than the lot holds', () => {
		const id = lot();
		useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		expect(
			fieldsOf(() => useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null })).lot
		).toBe('Only 1/2 batch left in this lot');
	});

	it('lists open lots oldest first, filtered by item', () => {
		const later = lot({ occurredAt: T0 + DAY });
		const earlier = lot();
		expect(openLots(db).map((l) => l.id)).toEqual([earlier, later]);
		expect(openLots(db, { itemIds: [flour] })).toEqual([]);
	});

	it('move records from and to', () => {
		const id = lot();
		moveLot(db, id, { to: 'freezer', occurredAt: T0 + DAY, userId: null });
		expect(getLot(db, id)!.location).toBe('freezer');
		const moves = db.select().from(lotMoves).where(eq(lotMoves.lotId, id)).all();
		expect(moves).toHaveLength(1);
		expect(moves[0]).toMatchObject({ fromLocation: 'fridge', toLocation: 'freezer' });
		const history = lotHistory(db, id);
		expect(history.find((h) => h.kind === 'move')).toMatchObject({
			fromLocation: 'fridge',
			toLocation: 'freezer'
		});
	});

	it('count to zero closes the lot', () => {
		const id = lot();
		countLot(db, id, { remainingBase: 1, occurredAt: T0 + DAY, userId: null });
		expect(getLot(db, id)!.remainingBase).toBeCloseTo(1);
		countLot(db, id, { remainingBase: 0, occurredAt: T0 + DAY, userId: null });
		const view = getLot(db, id)!;
		expect(view.remainingBase).toBeCloseTo(0);
		expect(view.status).toBe('closed');
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(0);
		const adjusts = lotHistory(db, id).filter((h) => h.kind === 'adjust');
		expect(adjusts.map((a) => a.qtyBase)).toEqual([-0.5, -1]);
	});

	it('toss writes off the remaining amount at cost', () => {
		const id = lot();
		useLot(db, { lotId: id, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		writeOffLot(db, id, {
			kind: 'tossed',
			reason: 'Dried out',
			occurredAt: T0 + DAY,
			userId: null
		});
		const view = getLot(db, id)!;
		expect(view.status).toBe('written_off');
		expect(view.remainingBase).toBeCloseTo(0);
		const wo = db.select().from(writeOffs).where(eq(writeOffs.lotId, id)).get()!;
		expect(wo).toMatchObject({ kind: 'tossed', subject: 'lot', reason: 'Dried out' });
		expect(wo.qty).toBeCloseTo(0.5);
		expect(wo.costCents).toBeCloseTo(240);
		expect(wo.retailCents).toBeNull();
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(0);
	});

	it("return puts a kit's ingredients back in proportion", () => {
		const { id, lineId } = kitLot();
		useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		const before = getItem(db, flour)!.avgCostCentsPerBase;
		returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null });
		const back = db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'kit_return')))
			.all();
		expect(back).toHaveLength(1);
		expect(back[0]).toMatchObject({ makeLineId: lineId, lotId: id, unitCostCents: 0.4 });
		expect(back[0].qtyBase).toBeCloseTo(50);
		const f = getItem(db, flour)!;
		expect(f.onHandBase).toBeCloseTo(950);
		expect(f.avgCostCentsPerBase).toBeCloseTo(before);
		expect(getLot(db, id)!.status).toBe('returned');
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(0);
	});

	it('refuses to return a lot that is not a kit', () => {
		const id = lot();
		expect(fieldsOf(() => returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null })).lot).toBe(
			'Only a prep kit can be returned'
		);
	});

	it('refuses to return a kit with no prep record', () => {
		const id = lot({ kit: true, sessionId: null });
		expect(fieldsOf(() => returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null })).lot).toBe(
			'This kit has no prep record to return'
		);
	});

	it('undo re-opens a returned kit and takes its ingredients back out', () => {
		const { id } = kitLot();
		useLot(db, { lotId: id, qtyBase: 0.5, occurredAt: T0 + DAY, userId: null });
		returnKitLot(db, id, { occurredAt: T0 + DAY, userId: null });
		expect(getItem(db, flour)!.onHandBase).toBeCloseTo(950);
		undoLotClose(db, id, 'Mis-tap', T0 + 2 * DAY);
		const back = db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'kit_return')))
			.get()!;
		expect(back.voidedAt).not.toBeNull();
		expect(getItem(db, flour)!.onHandBase).toBeCloseTo(900);
		const view = getLot(db, id)!;
		expect(view.status).toBe('open');
		expect(view.remainingBase).toBeCloseTo(0.5);
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(0.5);
	});

	it('a lot with no live rows closes with a real date', () => {
		const id = lot();
		db.update(stockMovements)
			.set({ voidedAt: T0 + DAY, voidReason: 'session voided' })
			.where(eq(stockMovements.lotId, id))
			.run();
		recomputeLot(db, id);
		const row = db.select().from(lots).where(eq(lots.id, id)).get()!;
		expect(row.status).toBe('closed');
		expect(Number.isFinite(row.closedAt)).toBe(true);
	});

	it('undo re-opens a tossed lot', () => {
		const id = lot();
		writeOffLot(db, id, { kind: 'tossed', reason: 'Oops', occurredAt: T0 + DAY, userId: null });
		undoLotClose(db, id, 'Mis-tap', T0 + 2 * DAY);
		const view = getLot(db, id)!;
		expect(view.status).toBe('open');
		expect(view.remainingBase).toBeCloseTo(1.5);
		expect(getItem(db, dough)!.onHandBase).toBeCloseTo(1.5);
		const wo = db.select().from(writeOffs).where(eq(writeOffs.lotId, id)).get()!;
		expect(wo.voidedAt).not.toBeNull();
		expect(fieldsOf(() => undoLotClose(db, id, 'Again', T0 + 2 * DAY)).lot).toBe(
			'Only a returned or tossed lot can be undone'
		);
	});

	it('refuses dates before the lot was made', () => {
		const id = lot();
		const msg = "Can't be before the day it was made";
		const before = T0 - DAY;
		expect(
			fieldsOf(() => useLot(db, { lotId: id, qtyBase: 1, occurredAt: before, userId: null }))
				.occurredAt
		).toBe(msg);
		expect(
			fieldsOf(() => moveLot(db, id, { to: 'freezer', occurredAt: before, userId: null }))
				.occurredAt
		).toBe(msg);
		expect(
			fieldsOf(() => countLot(db, id, { remainingBase: 1, occurredAt: before, userId: null }))
				.occurredAt
		).toBe(msg);
		expect(
			fieldsOf(() =>
				writeOffLot(db, id, { kind: 'tossed', reason: 'x', occurredAt: before, userId: null })
			).occurredAt
		).toBe(msg);
		const kit = kitLot().id;
		expect(
			fieldsOf(() => returnKitLot(db, kit, { occurredAt: before, userId: null })).occurredAt
		).toBe(msg);
	});

	it("a made item's average stays consistent after its unit changes", () => {
		const a = lot({ madeBase: 1 });
		const b = lot({ madeBase: 1, occurredAt: T0 + DAY });
		useLot(db, { lotId: a, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		useLot(db, { lotId: b, qtyBase: 1, occurredAt: T0 + DAY, userId: null });
		expect(getItem(db, dough)!.avgCostCentsPerBase).toBeCloseTo(480);
		db.update(items)
			.set({ dimension: 'count', displayUnit: 'each', basePerBatch: 48, countLabel: 'cookie' })
			.where(eq(items.id, dough))
			.run();
		recomputeItem(db, dough);
		expect(getItem(db, dough)!.avgCostCentsPerBase).toBeCloseTo(10);
		// A new lot in the new unit (480c a batch = 10c a cookie) keeps the same average.
		lot({ madeBase: 48, basePerBatch: 48, unitLabel: 'cookie', unitCostCents: 10 });
		expect(getItem(db, dough)!.avgCostCentsPerBase).toBeCloseTo(10);
	});

	it('a made item with no batch factor keeps its lot costs as recorded', () => {
		db.update(items)
			.set({ dimension: 'count', displayUnit: 'each', basePerBatch: null, countLabel: 'cookie' })
			.where(eq(items.id, dough))
			.run();
		lot({ madeBase: 48, basePerBatch: 48, unitLabel: 'cookie', unitCostCents: 10 });
		expect(getItem(db, dough)!.avgCostCentsPerBase).toBeCloseTo(10);
	});
});

describe('addStartingLot', () => {
	const cookies = (basePerBatch: number | null = 24) =>
		createItem(db, {
			name: 'Shortbread',
			kind: 'made',
			dimension: 'count',
			displayUnit: 'each',
			basePerBatch,
			countLabel: 'cookie'
		}).id;
	const lotRows = (itemId: string) => db.select().from(lots).where(eq(lots.itemId, itemId)).all();

	it('a starting lot is an open lot with no session', () => {
		const id = cookies();
		const lotId = addStartingLot(db, {
			itemId: id,
			amountBase: 12,
			location: 'freezer',
			occurredAt: T0,
			costCents: 600,
			userId: null
		});
		const lot = db.select().from(lots).where(eq(lots.id, lotId)).get()!;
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
		expect(getItem(db, id)!.onHandBase).toBe(12);
		const moves = db.select().from(stockMovements).where(eq(stockMovements.lotId, lotId)).all();
		expect(moves.map((m) => [m.type, m.qtyBase, m.unitCostCents])).toEqual([['lot_in', 12, 50]]);
	});

	it('a blank cost makes a lot with unknown cost', () => {
		const lotId = addStartingLot(db, {
			itemId: cookies(),
			amountBase: 6,
			location: 'fridge',
			occurredAt: T0,
			costCents: null,
			userId: null
		});
		expect(db.select().from(lots).where(eq(lots.id, lotId)).get()!.unitCostCents).toBeNull();
	});

	it("a made item with no batch size can't take a starting lot", () => {
		const id = cookies(null);
		expect(() =>
			addStartingLot(db, {
				itemId: id,
				amountBase: 6,
				location: 'fridge',
				occurredAt: T0,
				costCents: null,
				userId: null
			})
		).toThrow(NO_BATCH_SIZE);
		expect(lotRows(id)).toHaveLength(0);
	});

	it("a bought item can't take a starting lot", () => {
		expect(() =>
			addStartingLot(db, {
				itemId: flour,
				amountBase: 6,
				location: 'fridge',
				occurredAt: T0,
				costCents: null,
				userId: null
			})
		).toThrow('Only made items take a starting lot');
	});
});
