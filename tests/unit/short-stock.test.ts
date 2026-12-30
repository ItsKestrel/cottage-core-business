// Work already finished elsewhere is recorded even when the stock it took isn't here any more.
import { eq } from 'drizzle-orm';
import { newScope, runInScope } from '../../src/lib/core/action-scope';
import type { CoreDb } from '../../src/lib/core/db/types';
import { items, lots, products } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { getItem } from '../../src/lib/core/inventory/items';
import {
	addStartingLot,
	countLot,
	getLot,
	openLots,
	writeOffLot
} from '../../src/lib/core/kitchen/lots';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make-save';
import { recordPack } from '../../src/lib/core/products/packing';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { seedBusiness, type Business } from './helpers/business';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 10, 20, 12);
let db: CoreDb;
let b: Business;
beforeEach(async () => {
	db = await openTestDb();
	b = await seedBusiness(db, memoryFiles(), NOON);
});

const replay = async <T>(now: number, fn: () => Promise<T>) => {
	const scope = newScope({ now, replay: true });
	return { result: await runInScope(scope, fn), short: scope.short };
};
const doughLot = async (amountBase: number, occurredAt = NOON - 4 * HOUR) =>
	await addStartingLot(db, {
		itemId: b.doughItem,
		amountBase,
		location: 'fridge',
		occurredAt,
		costCents: null,
		userId: null
	});
const cookieLot = async (amountBase: number, occurredAt = NOON - 4 * HOUR) =>
	await addStartingLot(db, {
		itemId: b.cookieItem,
		amountBase,
		location: 'pantry',
		occurredAt,
		costCents: null,
		userId: null
	});
const needsCount = async (id: string) =>
	(await db.select().from(items).where(eq(items.id, id)).get())!.needsCountAt !== null;

/** A recipe that starts from stored dough: `batches` of it baked from the lot. */
async function bake(lotId: string, batches: number, occurredAt: number): Promise<SaveInput> {
	const r = (await getRecipe(db, b.cookies))!;
	const dough = (await getRecipe(db, b.dough))!.stages[0].id;
	return {
		recipeId: b.cookies,
		from: { kind: 'lots', stageId: dough, lots: [{ lotId, qtyBase: batches }] },
		stopStageId: r.stages[0].id,
		count: 12 * batches,
		location: 'pantry',
		links: {},
		occurredAt,
		userId: 'quinn'
	};
}
const pack = (packs: number, occurredAt = NOON - 2 * HOUR) =>
	recordPack(db, {
		productId: b.cookieBox,
		packs,
		location: 'fresh',
		occurredAt,
		userId: 'quinn'
	});
const messageOf = async (p: Promise<unknown>) =>
	await p.then(
		() => null,
		(e: ValidationError) => Object.values(e.fields)[0]
	);

it('a bake from a batch that was tossed is recorded', async () => {
	const lot = await doughLot(4);
	await writeOffLot(db, lot, {
		kind: 'tossed',
		reason: 'Old',
		occurredAt: NOON,
		userId: 'sam'
	});
	const input = await bake(lot, 3, NOON - 2 * HOUR);
	const { short } = await replay(NOON - 2 * HOUR, () => saveSession(db, input));
	expect(await getLot(db, lot)).toMatchObject({ remainingBase: -3, status: 'open' });
	expect((await getItem(db, b.doughItem))!.onHandBase).toBeCloseTo(-3);
	expect(await needsCount(b.doughItem)).toBe(true);
	expect(short).toEqual([{ itemId: b.doughItem, name: 'Dough', byText: '3 batches' }]);
});

it('a bake that took more than is left takes it all, below zero', async () => {
	const lot = await doughLot(2);
	const { short } = await replay(NOON, async () => saveSession(db, await bake(lot, 3, NOON)));
	expect((await getLot(db, lot))!.remainingBase).toBeCloseTo(-1);
	expect(short).toEqual([{ itemId: b.doughItem, name: 'Dough', byText: '1 batch' }]);
});

it('the same is refused as before when it is not a replay', async () => {
	const lot = await doughLot(2);
	expect(await messageOf(saveSession(db, await bake(lot, 3, NOON)))).toBe(
		'That is more than the lot holds'
	);
	await writeOffLot(db, lot, { kind: 'tossed', reason: 'Old', occurredAt: NOON, userId: null });
	expect(await messageOf(saveSession(db, await bake(lot, 1, NOON)))).toBe(
		'This lot is no longer available'
	);
	expect(await messageOf(pack(1))).toBe('Only 0 each Cookies on hand');
});

it('a voided lot is refused in a replay too', async () => {
	const lot = await doughLot(2);
	await db.update(lots).set({ voidedAt: NOON }).where(eq(lots.id, lot)).run();
	const input = await bake(lot, 1, NOON);
	expect(await messageOf(replay(NOON, () => saveSession(db, input)))).toBe(
		'This lot is no longer available'
	);
});

it('a pack takes the shortfall from the newest batch', async () => {
	const old = await cookieLot(6, NOON - 5 * HOUR);
	const newest = await cookieLot(6);
	const { short } = await replay(NOON - 2 * HOUR, () => pack(3));
	expect((await getLot(db, old))!.remainingBase).toBe(0);
	expect((await getLot(db, newest))!.remainingBase).toBeCloseTo(-6);
	expect(short).toEqual([{ itemId: b.cookieItem, name: 'Cookies', byText: '6 each' }]);
	expect((await db.select().from(products).get())!.freshQty).toBe(2);
});

it("a pack isn't taken from a batch made on a later day", async () => {
	const lot = await cookieLot(6);
	const later = await cookieLot(24, NOON + 24 * HOUR);
	await replay(NOON, () => pack(2));
	expect((await getLot(db, lot))!.remainingBase).toBeCloseTo(-6);
	expect((await getLot(db, later))!.remainingBase).toBeCloseTo(24);
});

it('a pack with no batch at all is still refused', async () => {
	expect(await messageOf(replay(NOON, () => pack(1)))).toBe('Only 0 each Cookies on hand');
});

describe('a batch below zero', () => {
	let lot: string;
	beforeEach(async () => {
		lot = await doughLot(2);
		await replay(NOON, async () => saveSession(db, await bake(lot, 3, NOON)));
	});

	it('shows, but is never offered for use', async () => {
		const of = { itemIds: [b.doughItem] };
		expect(await openLots(db, of)).toEqual([]);
		expect((await openLots(db, { ...of, short: true })).map((l) => l.amountText)).toEqual([
			'-1 batches'
		]);
	});

	it('closes and stops asking once counted at 0', async () => {
		await countLot(db, lot, { remainingBase: 0, occurredAt: NOON + HOUR, userId: null });
		expect(await getLot(db, lot)).toMatchObject({ remainingBase: 0, status: 'closed' });
		expect(await needsCount(b.doughItem)).toBe(false);
	});

	it("can't be tossed before it's counted", async () => {
		expect(
			await messageOf(
				writeOffLot(db, lot, { kind: 'tossed', reason: 'x', occurredAt: NOON, userId: null })
			)
		).toBe('Count this lot first');
	});
});

it('ingredient and finished-goods stock already go below zero', async () => {
	const recipe = await saveRecipe(
		db,
		recipeDraft({
			name: 'Big',
			stages: [stageDraft({ unit: 'batch' })],
			lines: [ingDraft(b.flour, { amount: '20000' })]
		})
	);
	await saveSession(db, {
		recipeId: recipe,
		from: { kind: 'scratch', batches: 1 },
		stopStageId: (await getRecipe(db, recipe))!.stages[0].id,
		count: 1,
		location: 'pantry',
		links: {},
		occurredAt: NOON,
		userId: null
	});
	expect((await getItem(db, b.flour))!.onHandBase).toBeLessThan(0);
	expect((await db.select().from(products).get())!.freshQty).toBe(-1);
});
