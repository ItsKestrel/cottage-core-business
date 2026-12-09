import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { eventSupplies, lots, stockMovements } from '../../src/lib/core/db/schema';
import { ValidationError } from '../../src/lib/core/errors';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { recordOpening, voidMovement } from '../../src/lib/core/inventory/ledger';
import { createLot } from '../../src/lib/core/kitchen/lots';
import { saveSession, voidSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { createEvent } from '../../src/lib/core/events/events';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { updateSettings } from '../../src/lib/core/settings';
import {
	bringBack,
	takeStock,
	usedCost,
	voidTaken,
	type TakeLink
} from '../../src/lib/core/inventory/take';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';
import { withTransaction } from '../../src/lib/core/db/transaction';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 5, 12);

let db: CoreDb;
let napkins: string;
let drizzle: string;
let older: string;
let newer: string;
let eventId: string;

beforeEach(async () => {
	db = await openTestDb();
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	napkins = (
		await createItem(db, {
			name: 'Napkins',
			kind: 'supply',
			dimension: 'count',
			displayUnit: 'each'
		})
	).id;
	await recordOpening(db, {
		itemId: napkins,
		qtyBase: 100,
		unitCostCents: 2,
		occurredAt: T0 - 3 * DAY,
		userId: null
	});
	drizzle = (
		await createItem(db, {
			name: 'Chocolate drizzle',
			kind: 'made',
			dimension: 'volume',
			displayUnit: 'ml',
			basePerBatch: 480
		})
	).id;
	const lot = async (at: number, cost: number | null) =>
		await createLot(db, {
			itemId: drizzle,
			sessionId: null,
			madeBase: 240,
			basePerBatch: 480,
			unitLabel: 'ml',
			unitCostCents: cost,
			location: 'fridge',
			kit: false,
			occurredAt: at,
			userId: null
		});
	older = await lot(T0 - 2 * DAY, 1);
	newer = await lot(T0 - DAY, null);
	eventId = (await createEvent(db, { name: 'Saturday Market', date: '2026-12-06' })).id;
});

/** A bare supply line to link the rows to. */
async function supply(itemId: string): Promise<{ eventSupplyId: string }> {
	const id = crypto.randomUUID();
	await db
		.insert(eventSupplies)
		.values({
			id,
			eventId,
			itemId,
			position: 1,
			containers: 1,
			qtyEach: 1,
			unit: 'each',
			qtyEachBase: 1,
			createdAt: T0
		})
		.run();
	return { eventSupplyId: id };
}

const remaining = async (id: string) =>
	(await db.select().from(lots).where(eq(lots.id, id)).get())!;
const onHand = async (id: string) => (await getItem(db, id))!.onHandBase;
const take = async (itemId: string, qtyBase: number, given?: { eventSupplyId: string }) => {
	const link = given ?? (await supply(itemId));
	return {
		link,
		r: await withTransaction(db, async (tx) =>
			takeStock(tx, {
				itemId,
				qtyBase,
				link,
				at: T0,
				userId: null,
				note: 'Taken to Saturday Market'
			})
		)
	};
};
const back = async (link: TakeLink, qtyBase: number) =>
	withTransaction(db, async (tx) => bringBack(tx, link, qtyBase, T0 + 1000, null));

describe('takeStock', () => {
	it('takes a bought item at its average cost', async () => {
		const { r } = await take(napkins, 30);
		expect(await onHand(napkins)).toBe(70);
		expect(r).toEqual({ takenBase: 30, costCents: 60, costKnown: true });
		const row = (await db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.type, 'take_out'))
			.get())!;
		expect(row).toMatchObject({ qtyBase: -30, unitCostCents: 2, note: 'Taken to Saturday Market' });
	});

	it('takes a made item from its oldest lots first', async () => {
		const { r } = await take(drizzle, 300);
		expect(await remaining(older)).toMatchObject({ remainingBase: 0, status: 'closed' });
		expect((await remaining(newer)).remainingBase).toBe(180);
		expect(r.takenBase).toBe(300);
		expect(r.costKnown).toBe(false);
		expect(await onHand(drizzle)).toBe(180);
	});

	it('a made item short in its lots takes what is there', async () => {
		const { r } = await take(drizzle, 600);
		expect(r.takenBase).toBe(480);
		expect(r.costKnown).toBe(false);
		expect((await remaining(older)).status).toBe('closed');
		expect((await remaining(newer)).status).toBe('closed');
	});
});

describe('bringBack', () => {
	it('what comes back goes into the lot it came from', async () => {
		const { link } = await take(drizzle, 300);
		await back(link, 120);
		expect((await remaining(newer)).remainingBase).toBe(240);
		expect(await remaining(older)).toMatchObject({ remainingBase: 60, status: 'open' });
		expect((await usedCost(db, link)).usedBase).toBe(180);
	});

	it('bringing back again replaces the earlier rows', async () => {
		const { link } = await take(drizzle, 300);
		await back(link, 120);
		await back(link, 0);
		expect((await remaining(older)).remainingBase).toBe(0);
		expect((await remaining(newer)).remainingBase).toBe(180);
		expect((await usedCost(db, link)).usedBase).toBe(300);
	});

	it('a bought item comes back at the cost it went out at', async () => {
		const { link } = await take(napkins, 30);
		await back(link, 10);
		expect(await onHand(napkins)).toBe(80);
		expect(await usedCost(db, link)).toEqual({
			takenBase: 30,
			usedBase: 20,
			costCents: 40,
			costKnown: true
		});
	});
});

describe('voidTaken', () => {
	it('puts everything back', async () => {
		const { link } = await take(drizzle, 300);
		await back(link, 50);
		const n = (await take(napkins, 30)).link;
		await withTransaction(db, async (tx) => {
			await voidTaken(tx, link, 'Removed', T0 + 2000);
			await voidTaken(tx, n, 'Removed', T0 + 2000);
		});
		expect(await remaining(older)).toMatchObject({ remainingBase: 240, status: 'open' });
		expect((await remaining(newer)).remainingBase).toBe(240);
		expect(await onHand(napkins)).toBe(100);
		expect(
			await db
				.select()
				.from(stockMovements)
				.where(
					and(isNull(stockMovements.voidedAt), eq(stockMovements.eventSupplyId, n.eventSupplyId))
				)
				.all()
		).toEqual([]);
	});
});

describe('undoing what a supply touched', () => {
	it("a supply's rows can't be voided from the item page", async () => {
		await take(napkins, 30);
		const row = (await db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.type, 'take_out'))
			.get())!;
		await expect(voidMovement(db, row.id, 'oops', T0 + 1000)).rejects.toThrow(
			"This came from an event's supplies - change it on the event"
		);
	});

	it('a session whose lot a supply used names the event', async () => {
		const flour = (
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
			occurredAt: T0 - 5 * DAY,
			userId: null
		});
		const recipeId = await saveRecipe(
			db,
			recipeDraft({
				name: 'Cookies',
				yieldCount: '30',
				stages: [stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour, { amount: '600', stage: 'bake' })]
			})
		);
		const stage = (await getRecipe(db, recipeId))!.stages[0];
		const r = await saveSession(db, {
			recipeId,
			from: { kind: 'scratch', batches: 1 },
			stopStageId: stage.id,
			count: 30,
			location: 'pantry',
			links: {},
			occurredAt: T0 - DAY,
			userId: null,
			orderId: null
		} as SaveInput);
		await take(stage.outputItem!.id, 10);
		try {
			await voidSession(db, r.sessionId, 'oops', T0 + 1000);
			throw new Error('voided');
		} catch (e) {
			expect(e).toBeInstanceOf(ValidationError);
			expect((e as ValidationError).fields).toEqual({
				session: "Remove it from Saturday Market's supplies first"
			});
		}
	});
});
