import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	lots,
	makeSessionLines,
	makeSessions,
	packs,
	productMovements,
	products,
	stockMovements,
	writeOffs
} from '../../src/lib/server/db/schema';
import { createItem, getItem, updateItem } from '../../src/lib/server/inventory/items';
import { recordOpening, recordPurchase, voidMovement } from '../../src/lib/server/inventory/ledger';
import { cascadeCosts } from '../../src/lib/server/kitchen/cascade';
import { madeItemCost } from '../../src/lib/server/recipes/links';
import { addStockByHand } from '../../src/lib/server/products/stock';
import { recordLeftovers } from '../../src/lib/server/selling/leftovers';
import { voidSale } from '../../src/lib/server/selling/sales';
import { getRecipe, saveRecipe } from '../../src/lib/server/recipes/recipes';
import { returnKitLot, writeOffLot } from '../../src/lib/server/kitchen/lots';
import { saveSession, type SaveInput } from '../../src/lib/server/kitchen/make';
import { createProduct } from '../../src/lib/server/products/products';
import { saveProductLines } from '../../src/lib/server/products/contents';
import { recordPack } from '../../src/lib/server/products/packing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateSettings } from '../../src/lib/server/settings';
import { listPaymentTypes } from '../../src/lib/server/selling/setup';
import { recordSale } from '../../src/lib/server/selling/sales';
import { recordExpense, voidExpense } from '../../src/lib/server/expenses/expenses';
import { orderLines, orders, saleLines, sales } from '../../src/lib/server/db/schema';
import { createOrder } from '../../src/lib/server/orders/orders';
import { pickUpOrder, undoPickup } from '../../src/lib/server/orders/pickup';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 20, 12);

let db: AppDb;
let flour: string;
let sugar: string;
let box: string;

function stockItem(name: string, kind: 'ingredient' | 'packaging', cents: number): string {
	const count = kind === 'packaging';
	const id = createItem(db, {
		name,
		kind,
		dimension: count ? 'count' : 'mass',
		displayUnit: count ? 'each' : 'g'
	}).id;
	recordOpening(db, {
		itemId: id,
		qtyBase: 10000,
		unitCostCents: cents,
		occurredAt: T0 - 10 * DAY,
		userId: null
	});
	return id;
}

/** A backdated purchase-like row, returning its cascade. */
const backdate = (itemId: string, cents: number, at = T0 - DAY) =>
	recordOpening(db, { itemId, qtyBase: 100, unitCostCents: cents, occurredAt: at, userId: null })
		.cascade;

const stagesOf = (id: string) => getRecipe(db, id)!.stages;
const stage = (id: string, name: string) => stagesOf(id).find((s) => s.name === name)!;

function save(recipeId: string, stopStageId: string, count: number, at = T0) {
	return saveSession(db, {
		recipeId,
		stopStageId,
		from: { kind: 'scratch', batches: 1 },
		count,
		location: 'pantry',
		links: {},
		occurredAt: at,
		userId: null
	} as SaveInput);
}

const session = (id: string) =>
	db.select().from(makeSessions).where(eq(makeSessions.id, id)).get()!;
const lot = (id: string) => db.select().from(lots).where(eq(lots.id, id)).get()!;
const lotIn = (lotId: string) =>
	db
		.select()
		.from(stockMovements)
		.where(and(eq(stockMovements.lotId, lotId), eq(stockMovements.type, 'lot_in')))
		.get()!;

/** 600 g flour makes 12 cookies: 50 cents a cookie at 1 cent a gram. */
function cookies(): string {
	return saveRecipe(
		db,
		recipeDraft({
			name: 'Cookies',
			yieldCount: '12',
			stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
			lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
		})
	);
}

/** Cutouts: 1 batch of Sugar cookie dough and 20 g flour, then 200 g Royal icing. */
function cutouts() {
	const dough = saveRecipe(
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
	const icing = saveRecipe(
		db,
		recipeDraft({
			name: 'Royal icing',
			stages: [stageDraft({ unit: 'mass', amountPerBatch: '600', amountUnit: 'g' })],
			lines: [ingDraft(sugar, { amount: '300' })]
		})
	);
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
				ingDraft(stage(dough, 'Mix dough').outputItem!.id, {
					amount: '1',
					unit: 'batch',
					stage: 'roll'
				}),
				ingDraft(flour, { amount: '20', stage: 'roll' }),
				ingDraft(stage(icing, 'Make').outputItem!.id, { amount: '200', unit: 'g', stage: 'dec' })
			]
		})
	);
	return { id, dough, icing };
}

const line = (kind: 'content' | 'packaging', itemId: string, amount: string) => ({
	key: 'k' + Math.random(),
	kind,
	itemId,
	amount,
	unit: 'each'
});

/** A product of 6 of the item in 1 box, packed once at T0. */
function packed(itemId: string, n = 1) {
	const productId = createProduct(db, {
		name: 'Half dozen',
		priceCents: 1200,
		taxable: false,
		forSale: true
	}).id;
	saveProductLines(db, productId, [line('content', itemId, '6'), line('packaging', box, '1')]);
	const { packId } = recordPack(db, {
		productId,
		packs: n,
		location: 'fresh',
		occurredAt: T0,
		userId: null
	});
	return { productId, packId };
}

const pack = (id: string) => db.select().from(packs).where(eq(packs.id, id)).get()!;
const packIdOf = (productId: string) =>
	db.select().from(packs).where(eq(packs.productId, productId)).get()!.id;
const productAvg = (id: string) =>
	db.select().from(products).where(eq(products.id, id)).get()!.avgCostCents;

beforeEach(() => {
	db = openDb(':memory:');
	flour = stockItem('Flour', 'ingredient', 1);
	sugar = stockItem('Sugar', 'ingredient', 2);
	box = stockItem('Kraft box', 'packaging', 50);
});

describe('cascadeCosts', () => {
	it('a backdated purchase re-costs a later session and its lot', () => {
		const recipe = cookies();
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		const cookie = stage(recipe, 'Bake').outputItem!.id;
		expect(session(r.sessionId).costCents).toBeCloseTo(600, 9);
		expect(lot(r.lotIds[0]).unitCostCents).toBeCloseTo(50, 9);

		// Flour's average becomes (1 + 4) / 2 = 2.5 cents a gram.
		expect(backdate(flour, 4)).toEqual({ sessions: 1, packs: 0, sales: 0, orders: 0 });

		const s = session(r.sessionId);
		expect(s.costCents).toBeCloseTo(1500, 9);
		expect(s.costIncomplete).toBe(false);
		const ing = db
			.select()
			.from(makeSessionLines)
			.where(eq(makeSessionLines.sessionId, r.sessionId))
			.get()!;
		expect(ing.unitCostCents).toBeCloseTo(2.5, 9);
		expect(ing.costCents).toBeCloseTo(1500, 9);
		const make = db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.makeLineId, ing.id))
			.get()!;
		expect(make.unitCostCents).toBeCloseTo(2.5, 9);
		expect(lot(r.lotIds[0]).unitCostCents).toBeCloseTo(125, 9);
		expect(lotIn(r.lotIds[0]).unitCostCents).toBeCloseTo(125, 9);
		expect(getItem(db, cookie)!.avgCostCentsPerBase).toBeCloseTo(125, 9);
	});

	it('the change flows through a linked recipe and a pack', () => {
		const { id, dough } = cutouts();
		const r = save(id, stage(id, 'Decorate').id, 24);
		const cutout = stage(id, 'Decorate').outputItem!.id;
		const { productId, packId } = packed(cutout);
		const children = db
			.select()
			.from(makeSessions)
			.where(eq(makeSessions.parentSessionId, r.sessionId))
			.all();
		const child = children.find((c) => c.recipeId === dough)!;
		const icing = children.find((c) => c.recipeId !== dough)!;
		// Dough 500 + 400 = 900; Cutouts 900 + 20 + 200 g icing (at 1 cent a gram) = 1120.
		expect(child.costCents).toBeCloseTo(900, 9);
		expect(session(r.sessionId).costCents).toBeCloseTo(1120, 9);
		const before = pack(packId);
		expect(before.costCents).toBeCloseTo((6 * 1120) / 24 + 50, 9);
		const avgBefore = productAvg(productId);

		expect(backdate(flour, 4)).toEqual({ sessions: 2, packs: 1, sales: 0, orders: 0 });

		// Flour 2.5: dough 1250 + 400 = 1650; Cutouts 1650 + 50 + 200 = 1900.
		expect(session(child.id).costCents).toBeCloseTo(1650, 9);
		expect(session(icing.id).costCents).toBeCloseTo(600, 9);
		expect(session(r.sessionId).costCents).toBeCloseTo(1900, 9);
		expect(lot(r.lotIds[0]).unitCostCents).toBeCloseTo(1900 / 24, 9);
		const after = pack(packId);
		expect(after.costCents).toBeCloseTo((6 * 1900) / 24 + 50, 9);
		expect(after.perPackCents).toBeCloseTo(after.costCents, 9);
		const content = db
			.select()
			.from(productMovements)
			.where(eq(productMovements.packId, packId))
			.get()!;
		expect(content.unitCostCents).toBeCloseTo(after.costCents, 9);
		expect(productAvg(productId)).not.toBeCloseTo(avgBefore, 6);
		expect(productAvg(productId)).toBeCloseTo(after.costCents, 9);
	});

	it('sessions dated before the purchase are untouched', () => {
		const recipe = cookies();
		const early = save(recipe, stage(recipe, 'Bake').id, 12, T0 - 3 * DAY);
		const late = save(recipe, stage(recipe, 'Bake').id, 12, T0);
		expect(backdate(flour, 4, T0 - 2 * DAY)).toEqual({
			sessions: 1,
			packs: 0,
			sales: 0,
			orders: 0
		});
		expect(session(early.sessionId).costCents).toBeCloseTo(600, 9);
		expect(lot(early.lotIds[0]).unitCostCents).toBeCloseTo(50, 9);
		expect(session(late.sessionId).costCents).toBeCloseTo(1500, 9);
	});

	it('a packaging purchase re-costs packs only', () => {
		const recipe = cookies();
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		const { productId, packId } = packed(stage(recipe, 'Bake').outputItem!.id);
		expect(pack(packId).costCents).toBeCloseTo(300 + 50, 9);

		// The box's average becomes (50 + 150) / 2 = 100.
		expect(backdate(box, 150)).toEqual({ sessions: 0, packs: 1, sales: 0, orders: 0 });
		expect(session(r.sessionId).costCents).toBeCloseTo(600, 9);
		expect(pack(packId).costCents).toBeCloseTo(400, 9);
		expect(pack(packId).perPackCents).toBeCloseTo(400, 9);
		const packaging = db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.itemId, box), eq(stockMovements.type, 'pack')))
			.get()!;
		expect(packaging.unitCostCents).toBeCloseTo(100, 9);
		expect(productAvg(productId)).toBeCloseTo(400, 9);
	});

	it("a tossed lot's write-off follows its new cost", () => {
		const recipe = cookies();
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		writeOffLot(db, r.lotIds[0], {
			kind: 'tossed',
			reason: 'burnt',
			occurredAt: T0,
			userId: null
		});
		const wo = () => db.select().from(writeOffs).where(eq(writeOffs.lotId, r.lotIds[0])).get()!;
		expect(wo().costCents).toBeCloseTo(600, 9);
		expect(backdate(flour, 4)).toEqual({ sessions: 1, packs: 0, sales: 0, orders: 0 });
		expect(wo().costCents).toBeCloseTo(12 * 125, 9);
		const out = db
			.select()
			.from(stockMovements)
			.where(and(eq(stockMovements.lotId, r.lotIds[0]), eq(stockMovements.type, 'lot_out')))
			.get()!;
		expect(out.unitCostCents).toBeCloseTo(125, 9);
	});

	it("a kit return follows its line's new cost", () => {
		const recipe = saveRecipe(
			db,
			recipeDraft({
				name: 'Kit cookies',
				stages: [
					stageDraft({ key: 'prep', name: 'Prep', kit: true, unit: 'batch' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
				],
				lines: [ingDraft(flour, { amount: '500', stage: 'prep' })]
			})
		);
		const r = save(recipe, stage(recipe, 'Prep').id, 1);
		returnKitLot(db, r.lotIds[0], { occurredAt: T0, userId: null });
		const ret = () =>
			db
				.select()
				.from(stockMovements)
				.where(and(eq(stockMovements.itemId, flour), eq(stockMovements.type, 'kit_return')))
				.get()!;
		expect(ret().unitCostCents).toBeCloseTo(1, 9);
		expect(backdate(flour, 4)).toEqual({ sessions: 1, packs: 0, sales: 0, orders: 0 });
		expect(ret().unitCostCents).toBeCloseTo(2.5, 9);
	});

	it('changes nothing when no later record used the item', () => {
		const recipe = cookies();
		save(recipe, stage(recipe, 'Bake').id, 12);
		expect(backdate(sugar, 9)).toEqual({ sessions: 0, packs: 0, sales: 0, orders: 0 });
	});
});

describe('cascadeCosts: sales', () => {
	const sell = (productId: string, qty: number, at: number) => {
		const id = crypto.randomUUID();
		recordSale(db, {
			id,
			occurredAt: at,
			eventId: null,
			paymentTypeId: listPaymentTypes(db).find((p) => p.label === 'Card')!.id,
			saleDiscount: { kind: 'amount', cents: 50 },
			lines: [{ kind: 'product', productId, qty, discount: null }],
			userId: null
		});
		return id;
	};
	const saleRow = (id: string) => db.select().from(sales).where(eq(sales.id, id)).get()!;
	const lineOf = (id: string) => db.select().from(saleLines).where(eq(saleLines.saleId, id)).get()!;

	beforeEach(() => updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' }));

	it('a backdated purchase re-costs a later sale line through its pack', () => {
		const recipe = cookies();
		save(recipe, stage(recipe, 'Bake').id, 12);
		const { productId, packId } = packed(stage(recipe, 'Bake').outputItem!.id, 2);
		const early = sell(productId, 1, T0 - 1000);
		const late = sell(productId, 2, T0 + 1000);
		expect(lineOf(late).unitCostCents).toBeCloseTo(350, 9);

		expect(backdate(flour, 4)).toEqual({ sessions: 1, packs: 1, sales: 1, orders: 0 });
		const perPack = pack(packId).perPackCents!;
		expect(perPack).toBeGreaterThan(350);
		expect(lineOf(late)).toMatchObject({ qty: 2 });
		expect(lineOf(late).unitCostCents).toBeCloseTo(perPack, 9);
		expect(lineOf(late).costCents).toBeCloseTo(2 * perPack, 9);
		expect(saleRow(late).costCents).toBeCloseTo(2 * perPack, 9);
		// A sale before the pack existed is history.
		expect(saleRow(early).costCents).toBeCloseTo(0, 9);
	});

	it('a corrected resale expense re-costs later sales of that product', () => {
		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		const resale = (price: number) => ({
			spentOn: '2026-11-20',
			amountCents: 10 * price,
			categoryId: null,
			payee: 'Wholesaler',
			lines: [{ kind: 'resale' as const, productId: mug, count: 10, priceEachCents: price }],
			userId: null
		});
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const first = recordExpense(db, resale(200), opts);
		const id = sell(mug, 2, T0 + 1000);
		expect(saleRow(id).costCents).toBeCloseTo(400, 9);

		const fixed = recordExpense(
			db,
			{ ...resale(300), replaces: { id: first.id, reason: 'wrong price' } },
			{ ...opts, now: T0 + 5 }
		);
		expect(fixed.cascade).toEqual({ sessions: 0, packs: 0, sales: 1, orders: 0 });
		expect(lineOf(id).unitCostCents).toBeCloseTo(300, 9);
		expect(saleRow(id).costCents).toBeCloseTo(600, 9);
	});

	const mugWithResale = () => {
		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		const resale = (price: number) => ({
			spentOn: '2026-11-20',
			amountCents: 10 * price,
			categoryId: null,
			payee: 'Wholesaler',
			lines: [{ kind: 'resale' as const, productId: mug, count: 10, priceEachCents: price }],
			userId: null
		});
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const first = recordExpense(db, resale(200), opts);
		const correct = (price: number) =>
			recordExpense(
				db,
				{ ...resale(price), replaces: { id: first.id, reason: 'wrong price' } },
				{ ...opts, now: T0 + 5 }
			);
		return { mug, correct };
	};
	const hand = (productId: string, qty: number, cents: number, at: number) =>
		addStockByHand(db, {
			productId,
			qty,
			unitCostCents: cents,
			frozen: false,
			occurredAt: at,
			userId: null
		});
	const toss = (productId: string, qty: number, at: number) =>
		recordLeftovers(db, {
			id: crypto.randomUUID(),
			eventId: null,
			occurredAt: at,
			userId: null,
			entries: [{ productId, qty, outcome: 'tossed', reason: 'Spoiled' }]
		});
	const offOf = (productId: string, at: number) => {
		const w = db
			.select()
			.from(writeOffs)
			.where(and(eq(writeOffs.productId, productId), eq(writeOffs.occurredAt, at)))
			.get()!;
		const m = db
			.select()
			.from(productMovements)
			.where(eq(productMovements.writeOffId, w.id))
			.get()!;
		return { cost: w.costCents, unit: m.unitCostCents };
	};

	it('a product write-off after the change re-costs; one before it is left alone', () => {
		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		hand(mug, 10, 100, T0 - 5 * DAY);
		toss(mug, 2, T0 - 2 * DAY);
		const resale = (price: number) => ({
			spentOn: '2026-11-20',
			amountCents: 10 * price,
			categoryId: null,
			payee: 'Wholesaler',
			lines: [{ kind: 'resale' as const, productId: mug, count: 10, priceEachCents: price }],
			userId: null
		});
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const first = recordExpense(db, resale(200), opts);
		const purchaseAt = db
			.select()
			.from(productMovements)
			.where(eq(productMovements.type, 'purchase'))
			.get()!.occurredAt;
		const after = purchaseAt + 1000;
		toss(mug, 3, after);
		expect(offOf(mug, after)).toEqual({ cost: 3 * 150, unit: 150 });

		recordExpense(
			db,
			{ ...resale(400), replaces: { id: first.id, reason: 'wrong price' } },
			{ ...opts, now: T0 + 5 }
		);
		// The average after the purchase is (100 + 400) / 2 = 250.
		expect(offOf(mug, after)).toEqual({ cost: 3 * 250, unit: 250 });
		expect(offOf(mug, T0 - 2 * DAY)).toEqual({ cost: 2 * 100, unit: 100 });
	});

	it('a voided sale is not re-costed', () => {
		const { mug, correct } = mugWithResale();
		const id = sell(mug, 2, T0 + 1000);
		voidSale(db, id, 'Undone', T0 + 2000);
		expect(correct(300).cascade).toEqual({ sessions: 0, packs: 0, sales: 0, orders: 0 });
		expect(lineOf(id).unitCostCents).toBeCloseTo(200, 9);
		expect(saleRow(id).costCents).toBeCloseTo(400, 9);
	});

	it('a sale whose cost becomes complete counts as changed, even at the same total', () => {
		const mk = (name: string) =>
			createProduct(db, { name, priceCents: 1500, taxable: false, forSale: true }).id;
		const mug = mk('Mug');
		const cup = mk('Cup');
		const buy = (lines: { productId: string; price: number }[]) => ({
			spentOn: '2026-11-20',
			amountCents: lines.reduce((s, l) => s + 10 * l.price, 0),
			categoryId: null,
			payee: 'Wholesaler',
			lines: lines.map((l) => ({
				kind: 'resale' as const,
				productId: l.productId,
				count: 10,
				priceEachCents: l.price
			})),
			userId: null
		});
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const first = recordExpense(db, buy([{ productId: mug, price: 200 }]), opts);
		// One mug at 200 and one cup with no cost yet: 200, cost incomplete.
		const id = crypto.randomUUID();
		recordSale(db, {
			id,
			occurredAt: T0 + 1000,
			eventId: null,
			paymentTypeId: listPaymentTypes(db).find((p) => p.label === 'Card')!.id,
			saleDiscount: null,
			lines: [
				{ kind: 'product', productId: mug, qty: 1, discount: null },
				{ kind: 'product', productId: cup, qty: 1, discount: null }
			],
			userId: null
		});
		expect(saleRow(id)).toMatchObject({ costCents: 200, costIncomplete: true });
		// The receipt really was both at 100 each: the same 200, now complete.
		const fixed = recordExpense(
			db,
			{
				...buy([
					{ productId: mug, price: 100 },
					{ productId: cup, price: 100 }
				]),
				replaces: { id: first.id, reason: 'missed a line' }
			},
			{ ...opts, now: T0 + 5 }
		);
		expect(saleRow(id)).toMatchObject({ costCents: 200, costIncomplete: false });
		expect(fixed.cascade).toEqual({ sessions: 0, packs: 0, sales: 1, orders: 0 });
	});

	it('each product re-costs from its own changed date, not the earliest of the save', () => {
		const recipe = cookies();
		save(recipe, stage(recipe, 'Bake').id, 12);
		// The cookie product: hand stock early, then its pack at T0.
		const { productId: box6 } = packed(stage(recipe, 'Bake').outputItem!.id, 2);
		hand(box6, 4, 100, T0 - 5 * DAY);
		// Sold between the mug's purchase date and the pack, at a non-zero average.
		const mid = sell(box6, 1, T0 - DAY / 2);
		expect(lineOf(mid).unitCostCents).toBeCloseTo(100, 9);
		// Stock added by hand, backdated before that sale: no cascade, so the sale keeps 100 while
		// its date's average is now 250. A re-cost of that sale would show.
		hand(box6, 4, 400, T0 - 3 * DAY);

		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		// One save: flour bought before the pack (its pack re-costs, from T0), and a mug change
		// two days back.
		const before = pack(packIdOf(box6)).perPackCents!;
		recordPurchase(
			db,
			{
				itemId: flour,
				qtyBase: 100,
				totalCents: 400,
				occurredAt: T0 - DAY,
				userId: null,
				expenseLineId: 'x'
			},
			{ cascade: false }
		);
		const r = cascadeCosts(db, [flour], T0 - DAY, [{ productId: mug, at: T0 - 2 * DAY }]);
		expect(r.packs).toBe(1);
		expect(pack(packIdOf(box6)).perPackCents).toBeGreaterThan(before);
		expect(lineOf(mid).unitCostCents).toBeCloseTo(100, 9);
	});

	it('prices and tax on the sale never change', () => {
		const recipe = cookies();
		save(recipe, stage(recipe, 'Bake').id, 12);
		const { productId } = packed(stage(recipe, 'Bake').outputItem!.id, 2);
		const id = sell(productId, 2, T0 + 1000);
		const before = { sale: saleRow(id), line: lineOf(id) };
		backdate(flour, 4);
		const { costCents: _sc, costIncomplete: _si, ...saleRest } = saleRow(id);
		const { costCents: _bc, costIncomplete: _bi, ...saleBefore } = before.sale;
		expect(saleRest).toEqual(saleBefore);
		const { costCents: _lc, unitCostCents: _lu, ...lineRest } = lineOf(id);
		const { costCents: _x, unitCostCents: _y, ...lineBefore } = before.line;
		expect(lineRest).toEqual(lineBefore);
	});
});

describe('cascadeCosts: orders', () => {
	beforeEach(() => updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' }));

	it("voiding the purchase that set a product's average re-costs a picked-up order", () => {
		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		addStockByHand(db, {
			productId: mug,
			qty: 10,
			unitCostCents: 100,
			frozen: false,
			occurredAt: T0 - 5 * DAY,
			userId: null
		});
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const bought = recordExpense(
			db,
			{
				spentOn: '2026-11-20',
				amountCents: 3000,
				categoryId: null,
				payee: 'Wholesaler',
				lines: [{ kind: 'resale' as const, productId: mug, count: 10, priceEachCents: 300 }],
				userId: null
			},
			opts
		);
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-11-21',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: mug, qty: 2, discount: null }]
			},
			null,
			T0
		).id;
		pickUpOrder(db, o, null, T0 + 1000);
		const line = () => db.select().from(orderLines).where(eq(orderLines.orderId, o)).get()!;
		const row = () => db.select().from(orders).where(eq(orders.id, o)).get()!;
		// The average is (100 + 300) / 2 = 200.
		expect(line()).toMatchObject({ unitCostCents: 200, costCents: 400 });

		const r = voidExpense(db, bought.id, 'wrong receipt', T0 + 5000);
		expect(r.cascade).toEqual({ sessions: 0, packs: 0, sales: 0, orders: 1 });
		expect(line()).toMatchObject({ unitCostCents: 100, costCents: 200 });
		expect(row()).toMatchObject({ costCents: 200, costIncomplete: false });
		const m = db
			.select()
			.from(productMovements)
			.where(eq(productMovements.orderLineId, line().id))
			.get()!;
		expect(m.unitCostCents).toBe(100);
	});

	it("voiding the purchase behind a picked-up custom line's lot re-costs the line", () => {
		const recipe = cookies();
		// A second flour cost before the session: the average is (1 + 4) / 2 = 2.5 cents a gram.
		const bought = recordOpening(db, {
			itemId: flour,
			qtyBase: 100,
			unitCostCents: 4,
			occurredAt: T0 - DAY,
			userId: null
		});
		const custom = (qty: number) => ({
			kind: 'custom' as const,
			description: 'Party cookies',
			qty,
			priceCents: 300,
			recipeId: recipe,
			taxable: false,
			discount: null
		});
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-11-21',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [custom(12)]
			},
			null,
			T0 - 2 * DAY
		).id;
		const r = saveSession(db, {
			recipeId: recipe,
			stopStageId: stage(recipe, 'Bake').id,
			from: { kind: 'scratch', batches: 1 },
			count: 12,
			location: 'pantry',
			links: {},
			occurredAt: T0,
			userId: null,
			orderId: o
		} as SaveInput);
		const made = db.select().from(lots).where(eq(lots.sessionId, r.sessionId)).get()!;
		expect(made.unitCostCents).toBeCloseTo(125, 9);
		pickUpOrder(db, o, null, T0 + 1000);
		const line = () => db.select().from(orderLines).where(eq(orderLines.orderId, o)).get()!;
		const row = () => db.select().from(orders).where(eq(orders.id, o)).get()!;
		expect(line().unitCostCents).toBeCloseTo(125, 9);
		expect(row().costCents).toBeCloseTo(1500, 9);

		// Without it, flour is back to 1 cent a gram: 50 cents a cookie.
		const result = voidMovement(db, bought.id, 'typed wrong', T0 + 5000);
		expect(result).toEqual({ sessions: 1, packs: 0, sales: 0, orders: 1 });
		expect(lot(made.id).unitCostCents).toBeCloseTo(50, 9);
		expect(line().unitCostCents).toBeCloseTo(50, 9);
		expect(line().costCents).toBeCloseTo(600, 9);
		expect(row()).toMatchObject({ costIncomplete: false });
		expect(row().costCents).toBeCloseTo(600, 9);
	});

	it('an order moved back from Picked up is not re-costed', () => {
		const mug = createProduct(db, {
			name: 'Mug',
			priceCents: 1500,
			taxable: false,
			forSale: true
		}).id;
		const opts = { timeZone: 'UTC', now: T0, receiptsDir: mkdtempSync(join(tmpdir(), 'rc-')) };
		const bought = recordExpense(
			db,
			{
				spentOn: '2026-11-20',
				amountCents: 3000,
				categoryId: null,
				payee: 'Wholesaler',
				lines: [{ kind: 'resale' as const, productId: mug, count: 10, priceEachCents: 300 }],
				userId: null
			},
			opts
		);
		const o = createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-11-21',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: mug, qty: 2, discount: null }]
			},
			null,
			T0
		).id;
		pickUpOrder(db, o, null, T0 + 1000);
		undoPickup(db, o, 'Moved back from Picked up', T0 + 2000);
		const r = voidExpense(db, bought.id, 'wrong receipt', T0 + 5000);
		expect(r.cascade.orders).toBe(0);
		expect(
			db.select().from(orderLines).where(eq(orderLines.orderId, o)).get()!.unitCostCents
		).toBeNull();
	});
});

describe('No cost items', () => {
	const water = () => {
		const id = stockItem('Tap water', 'ingredient', 0.5);
		updateItem(db, id, {
			name: 'Tap water',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			noCost: true
		});
		return id;
	};
	const withWater = (waterId: string) =>
		saveRecipe(
			db,
			recipeDraft({
				name: 'Wet cookies',
				yieldCount: '12',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [
					ingDraft(flour, { amount: '600', stage: 'bake' }),
					ingDraft(waterId, { amount: '100', stage: 'bake' })
				]
			})
		);

	it('a No cost ingredient leaves the recipe cost complete', () => {
		const recipe = getRecipe(db, withWater(water()))!;
		expect(recipe.cost.missingCost).toBe(false);
		expect(recipe.cost.batchCents).toBeCloseTo(600, 9);
		const line = recipe.lines.find((l) => l.kind === 'ingredient' && l.itemName === 'Tap water');
		expect(line).toMatchObject({ hasCost: true, centsPerBase: 0 });
	});

	it('a make session using a No cost item is not cost incomplete', () => {
		const recipe = withWater(water());
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		expect(session(r.sessionId).costIncomplete).toBe(false);
		expect(session(r.sessionId).costCents).toBeCloseTo(600, 9);
	});

	it('turning No cost on re-costs earlier make sessions', () => {
		const recipe = cookies();
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		expect(session(r.sessionId).costCents).toBeCloseTo(600, 9);
		updateItem(db, flour, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g',
			noCost: true
		});
		expect(session(r.sessionId).costCents).toBe(0);
		expect(session(r.sessionId).costIncomplete).toBe(false);
	});

	it('a No cost packaging item leaves the pack complete', () => {
		updateItem(db, box, {
			name: 'Kraft box',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each',
			noCost: true
		});
		const recipe = cookies();
		save(recipe, stage(recipe, 'Bake').id, 12);
		const { packId } = packed(stage(recipe, 'Bake').outputItem!.id);
		expect(pack(packId).costIncomplete).toBe(false);
		expect(pack(packId).costCents).toBeCloseTo(300, 9);
	});

	it('a No cost made item makes $0 lots and complete estimates', () => {
		const recipe = cookies();
		const cookie = stage(recipe, 'Bake').outputItem!.id;
		const item = getItem(db, cookie)!;
		updateItem(db, cookie, {
			name: item.name,
			kind: 'made',
			dimension: item.dimension,
			displayUnit: item.displayUnit,
			basePerBatch: item.basePerBatch,
			countLabel: item.countLabel,
			noCost: true
		});
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		expect(lot(r.lotIds[0]).unitCostCents).toBe(0);
		expect(madeItemCost(db, cookie)).toEqual({ centsPerBase: 0, incomplete: false });
	});

	it('turning No cost on and off re-flags past sessions and packs for an unpriced item', () => {
		const tap = createItem(db, {
			name: 'Tap water',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		}).id;
		const twine = createItem(db, {
			name: 'Twine',
			kind: 'packaging',
			dimension: 'count',
			displayUnit: 'each'
		}).id;
		const set = (id: string, kind: 'ingredient' | 'packaging', noCost: boolean) =>
			updateItem(db, id, {
				name: id === tap ? 'Tap water' : 'Twine',
				kind,
				dimension: kind === 'ingredient' ? 'mass' : 'count',
				displayUnit: kind === 'ingredient' ? 'g' : 'each',
				noCost
			});
		const recipe = withWater(tap);
		const r = save(recipe, stage(recipe, 'Bake').id, 12);
		const productId = createProduct(db, {
			name: 'Tied half dozen',
			priceCents: 1200,
			taxable: false,
			forSale: true
		}).id;
		saveProductLines(db, productId, [
			line('content', stage(recipe, 'Bake').outputItem!.id, '6'),
			line('packaging', twine, '1')
		]);
		const { packId } = recordPack(db, {
			productId,
			packs: 1,
			location: 'fresh',
			occurredAt: T0,
			userId: null
		});
		expect(session(r.sessionId).costIncomplete).toBe(true);
		expect(pack(packId).costIncomplete).toBe(true);

		set(tap, 'ingredient', true);
		set(twine, 'packaging', true);
		expect(session(r.sessionId).costIncomplete).toBe(false);
		expect(pack(packId).costIncomplete).toBe(false);
		// A later cascade through the session keeps it complete.
		backdate(flour, 2, T0 - DAY);
		expect(session(r.sessionId).costIncomplete).toBe(false);

		set(tap, 'ingredient', false);
		set(twine, 'packaging', false);
		expect(session(r.sessionId).costIncomplete).toBe(true);
		expect(pack(packId).costIncomplete).toBe(true);
	});

	it('a made item whose recipe has no ingredients yet has an unknown cost, not $0', () => {
		const id = saveRecipe(
			db,
			recipeDraft({
				name: 'Plain base',
				stages: [stageDraft({ key: 'mix', name: 'Mix', unit: 'batch' })],
				lines: []
			})
		);
		const base = stage(id, 'Mix').outputItem!.id;
		expect(madeItemCost(db, base)).toEqual({ centsPerBase: 0, incomplete: true });
		const user = withWater(base);
		const line = getRecipe(db, user)!.lines.find(
			(l) => l.kind === 'ingredient' && l.itemId === base
		);
		expect(line).toMatchObject({ hasCost: false });
		expect(getRecipe(db, user)!.cost.missingCost).toBe(true);
	});
});
