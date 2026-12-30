// Work done from a recipe, contents or prices that have changed since is recorded as it was done.
import { and, eq } from 'drizzle-orm';
import type { CoreDb } from '../../src/lib/core/db/types';
import { withTransaction } from '../../src/lib/core/db/transaction';
import {
	lots,
	makeSessions,
	orderLines,
	orders,
	products,
	recipeLines
} from '../../src/lib/core/db/schema';
import { getItem } from '../../src/lib/core/inventory/items';
import { addStartingLot, getLot, openLots } from '../../src/lib/core/kitchen/lots';
import { saveSession } from '../../src/lib/core/kitchen/make-save';
import { createOrder } from '../../src/lib/core/orders/orders';
import { productLines as contentsOf, saveProductLines } from '../../src/lib/core/products/contents';
import { recordPack } from '../../src/lib/core/products/packing';
import { updateProduct } from '../../src/lib/core/products/products';
import { getRecipe, saveRecipe, toDraft } from '../../src/lib/core/recipes/recipes';
import { updateSettings } from '../../src/lib/core/settings';
import { captureBasis, withBasis } from '../../src/lib/sync/basis';
import type { Basis } from '../../src/lib/sync/types';
import { seedBusiness, ymd, type Business } from './helpers/business';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';
import { openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';

let db: CoreDb;
let b: Business;
beforeEach(async () => {
	db = await openTestDb();
	b = await seedBusiness(db, memoryFiles());
});

/** As it reaches the server. */
const sent = (basis: Basis): Basis => JSON.parse(JSON.stringify(basis));
const run = <T>(basis: Basis, fn: () => Promise<T>) =>
	withTransaction(db, (t) => withBasis(t, basis, fn));

async function dump() {
	const client = (db as unknown as { $client: { prepare(q: string): { all(): any[] } } }).$client;
	const names = client
		.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")
		.all();
	return Object.fromEntries(
		names.map(({ name }) => [
			name,
			client
				.prepare(`select * from "${name}"`)
				.all()
				.map((r) => JSON.stringify(r))
				.sort()
		])
	);
}

const editDough = async (amount: string) => {
	const draft = toDraft((await getRecipe(db, b.dough))!);
	draft.lines[0] = { ...draft.lines[0], amount } as (typeof draft.lines)[0];
	await saveRecipe(db, draft, b.dough);
};
const makeDough = async (stopStageId: string) =>
	await saveSession(db, {
		recipeId: b.dough,
		from: { kind: 'scratch', batches: 1 },
		stopStageId,
		count: 1,
		location: 'fridge',
		separateKits: false,
		links: {},
		occurredAt: Date.now(),
		userId: 'quinn',
		orderId: null
	});

it('a session uses the recipe it was made from', async () => {
	const stage = (await getRecipe(db, b.dough))!.stages[0].id;
	const basis = sent(await captureBasis(db, { recipes: [b.dough] }));
	await editDough('600');
	const before = (await getItem(db, b.flour))!.onHandBase;
	await run(basis, () => makeDough(stage));
	expect((await getItem(db, b.flour))!.onHandBase).toBeCloseTo(before - 500);
	const line = (await getRecipe(db, b.dough))!.lines[0];
	expect(line.kind !== 'extra' && line.qty).toBe(600);
});

it('a stage that has gone since still names where the session stopped', async () => {
	const stage = (await getRecipe(db, b.dough))!.stages[0].id;
	const basis = sent(await captureBasis(db, { recipes: [b.dough] }));
	const draft = toDraft((await getRecipe(db, b.dough))!);
	draft.stages[0].key = 'new-1';
	draft.lines = draft.lines.map((l) => ({ ...l, stage: 'new-1' }));
	draft.steps = [];
	await saveRecipe(db, draft, b.dough);
	await run(basis, () => makeDough(stage));
	const s = (await db.select().from(makeSessions).all())[0];
	expect(s.stopStageName).toBe('Mix');
	expect((await openLots(db, { itemIds: [b.doughItem] })).length).toBe(1);
});

it('a stored batch chosen for a linked ingredient is used after the recipe was saved again', async () => {
	const lotId = await addStartingLot(db, {
		itemId: b.doughItem,
		amountBase: 2,
		location: 'fridge',
		occurredAt: Date.now() - 3_600_000,
		costCents: null,
		userId: null
	});
	// The dough goes in at the second stage: one in the first is always made at the time.
	const pie = await saveRecipe(
		db,
		recipeDraft({
			name: 'Pie',
			stages: [
				stageDraft({ key: 's1', name: 'Filling', stores: false }),
				stageDraft({ key: 's2', name: 'Bake' })
			],
			lines: [
				ingDraft(b.flour, { amount: '10' }),
				ingDraft(b.doughItem, { amount: '1', unit: 'batch', stage: 's2' })
			]
		})
	);
	const from = { kind: 'scratch', batches: 1 } as const;
	const saved = (await getRecipe(db, pie))!;
	const lineKey = (await db
		.select()
		.from(recipeLines)
		.where(and(eq(recipeLines.recipeId, pie), eq(recipeLines.itemId, b.doughItem)))
		.get())!.id;
	const basis = sent(await captureBasis(db, { recipes: [pie] }));
	await saveRecipe(db, toDraft(saved), pie);
	const made = await run(basis, () =>
		saveSession(db, {
			recipeId: pie,
			from,
			stopStageId: saved.stages[1].id,
			count: 12,
			location: 'pantry',
			separateKits: false,
			links: { [lineKey]: { kind: 'use', lots: [{ lotId, qtyBase: 1 }] } },
			occurredAt: Date.now(),
			userId: 'quinn',
			orderId: null
		})
	);
	expect(made.lotIds).toHaveLength(1);
	expect((await getLot(db, lotId))!.remainingBase).toBeCloseTo(1);
	expect(await db.select().from(makeSessions).all()).toHaveLength(1);
});

it('a pack uses the contents it was packed with', async () => {
	await addStartingLot(db, {
		itemId: b.cookieItem,
		amountBase: 24,
		location: 'pantry',
		occurredAt: Date.now() - 3_600_000,
		costCents: 100,
		userId: null
	});
	const basis = sent(await captureBasis(db, { products: [b.cookieBox] }));
	const lines = (await contentsOf(db, b.cookieBox)).map((l) => ({
		key: l.id,
		kind: l.kind,
		itemId: l.itemId,
		amount: l.kind === 'content' ? '8' : '1',
		unit: l.unit,
		newName: ''
	}));
	await saveProductLines(db, b.cookieBox, lines);
	await run(basis, () =>
		recordPack(db, {
			productId: b.cookieBox,
			packs: 2,
			location: 'fresh',
			occurredAt: Date.now(),
			userId: 'quinn'
		})
	);
	const left = (await db.select().from(lots).where(eq(lots.itemId, b.cookieItem)).get())!;
	expect(left.remainingBase).toBeCloseTo(12);
	expect((await contentsOf(db, b.cookieBox))[0].amountText).toBe('8');
});

it('an order has the price and tax quoted', async () => {
	const basis = sent(await captureBasis(db, { order: { productIds: [b.cookieBox] } }));
	await updateProduct(db, b.cookieBox, {
		name: 'Cookie box',
		priceCents: 900,
		taxable: false,
		forSale: true,
		color: null
	});
	await updateSettings(db, { taxRateBps: 1000 });
	const { id } = await run(basis, () =>
		createOrder(
			db,
			{
				customer: { name: 'Ana' },
				dueDate: ymd(Date.now() + 86_400_000),
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: b.cookieBox, qty: 1, discount: null }]
			},
			null,
			Date.now()
		)
	);
	expect((await db.select().from(orders).where(eq(orders.id, id)).get())!).toMatchObject({
		taxRateBps: 700,
		taxCents: 42,
		totalCents: 642
	});
	expect(
		(await db.select().from(orderLines).where(eq(orderLines.orderId, id)).get())!
	).toMatchObject({ listPriceCents: 600, taxable: true });
	expect((await db.select().from(products).get())!).toMatchObject({
		priceCents: 900,
		taxable: false
	});
});

it('an item now stored by another recipe is found where it was', async () => {
	const basis = sent(await captureBasis(db, { recipes: [b.dough] }));
	const stage = (await getRecipe(db, b.dough))!.stages[0].id;
	const own = toDraft((await getRecipe(db, b.dough))!);
	own.stages[0].outputName = 'Old dough';
	await saveRecipe(db, { ...own, name: 'Old dough' }, b.dough);
	const other = await saveRecipe(db, {
		...own,
		name: 'Dough',
		stages: [{ ...own.stages[0], key: 'x', outputName: '' }],
		lines: own.lines.map((l) => ({ ...l, stage: 'x' })),
		steps: []
	});
	const before = await dump();
	await run(basis, async () => {
		expect((await getRecipe(db, b.dough))!.stages[0].id).toBe(stage);
	});
	expect(await dump()).toEqual(before);
	expect((await getRecipe(db, other))!.name).toBe('Dough');
});

describe('putting a basis in and out', () => {
	const all = () =>
		captureBasis(db, {
			recipes: [b.cookies],
			products: [b.cookieBox],
			order: { productIds: [b.cookieBox] }
		});
	const changeEverything = async () => {
		await editDough('700');
		await saveProductLines(db, b.cookieBox, []);
		await updateSettings(db, { taxMode: 'off' });
	};

	it('carries every recipe a recipe links to', async () => {
		expect((await all()).rows.recipes.map((r) => r.id).sort()).toEqual([b.cookies, b.dough].sort());
	});

	it('leaves every table as it was', async () => {
		const basis = sent(await all());
		await changeEverything();
		const before = await dump();
		await run(basis, async () => {});
		expect(await dump()).toEqual(before);
	});

	it('leaves nothing behind when the work fails', async () => {
		const basis = sent(await all());
		await changeEverything();
		const before = await dump();
		await expect(
			run(basis, async () => {
				await makeDough((await getRecipe(db, b.dough))!.stages[0].id);
				throw new Error('no');
			})
		).rejects.toThrow('no');
		expect(await dump()).toEqual(before);
	});
});
