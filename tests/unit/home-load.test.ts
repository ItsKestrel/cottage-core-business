import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AREAS, type Area } from '../../src/lib/areas';
import { products, users } from '../../src/lib/core/db/schema';
import { writeState } from '../../src/lib/server/backup/state';
import { updateSettings } from '../../src/lib/core/settings';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { createItem, updateItem } from '../../src/lib/core/inventory/items';
import { saveSession, type SaveInput } from '../../src/lib/core/kitchen/make';
import { getRecipe, saveRecipe } from '../../src/lib/core/recipes/recipes';
import { createProduct } from '../../src/lib/core/products/products';
import { saveProductLines } from '../../src/lib/core/products/contents';
import { recordSale, voidSale } from '../../src/lib/core/selling/sales';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import { addStockByHand, freeze } from '../../src/lib/core/products/stock';
import { createOrder, setStatusByHand } from '../../src/lib/core/orders/orders';
import { createEvent } from '../../src/lib/core/events/events';
import { pickUpOrder } from '../../src/lib/core/orders/pickup';
import { recordPayment } from '../../src/lib/core/orders/payments';
import { ingDraft, recipeDraft, stageDraft } from './recipe-fixtures';

const DAY = 86_400_000;

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

vi.mock('../../src/lib/core/products/stock', async (orig) => {
	const m = await orig<typeof import('../../src/lib/core/products/stock')>();
	return { ...m, stockByProduct: vi.fn(m.stockByProduct) };
});
vi.mock('../../src/lib/core/orders/set-aside', async (orig) => {
	const m = await orig<typeof import('../../src/lib/core/orders/set-aside')>();
	return { ...m, heldByProduct: vi.fn(m.heldByProduct) };
});

import { load } from '../../src/routes/(app)/page.backend';
import { stockByProduct } from '../../src/lib/core/products/stock';
import { heldByProduct } from '../../src/lib/core/orders/set-aside';
import { QUINN, testEvent, testHost } from './helpers/event';
import { memoryFiles } from './helpers/memory-files';
import { openDb, type AppDb } from '../../src/lib/server/db';

const runAs = async (areas: readonly Area[]) =>
	(await load(
		testEvent({ db, url: '/', user: { ...QUINN, areas: [...areas] }, host: testHost(db) })
	)) as Record<string, unknown>;
const run = () => runAs(AREAS);

const savedEnv = { data: process.env.DATA_DIR, copy: process.env.BACKUP_COPY_DIR };
let dataDir: string;

afterEach(() => {
	if (savedEnv.data === undefined) delete process.env.DATA_DIR;
	else process.env.DATA_DIR = savedEnv.data;
	if (savedEnv.copy === undefined) delete process.env.BACKUP_COPY_DIR;
	else process.env.BACKUP_COPY_DIR = savedEnv.copy;
	rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
	dataDir = mkdtempSync(join(tmpdir(), 'home-backup-'));
	process.env.DATA_DIR = dataDir;
	delete process.env.BACKUP_COPY_DIR;
	db = openDb(':memory:');
	await updateSettings(db, {
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC'
	});
});

it('returns server-formatted money strings alongside the cents', async () => {
	expect(await run()).toMatchObject({
		salesCents: 0,
		grossProfitCents: 0,
		netCents: 0,
		salesText: '$0.00',
		grossProfitText: '$0.00',
		netText: '$0.00'
	});
});

it('reports no items and nothing running low on a fresh database', async () => {
	expect(await run()).toMatchObject({ hasItems: false, runningLowCount: 0, runningLow: [] });
});

it('lists low items for the Running low card', async () => {
	await createItem(db, {
		name: 'Flour',
		kind: 'ingredient',
		dimension: 'mass',
		displayUnit: 'lb',
		minimum: 10
	});
	const data = (await run()) as {
		hasItems: boolean;
		runningLowCount: number;
		runningLow: { id: string; name: string; onHandText: string; minimumText: string }[];
	};
	expect(data.hasItems).toBe(true);
	expect(data.runningLowCount).toBe(1);
	expect(data.runningLow[0]).toMatchObject({
		name: 'Flour',
		onHandText: '0 lb',
		minimumText: '10 lb'
	});
});

it("counts this month's business expenses and leaves out last month", async () => {
	const categoryId = (await listExpenseCategories(db))[0].id;
	const dir = mkdtempSync(join(tmpdir(), 'home-'));
	const spend = async (spentOn: string, amountCents: number) =>
		await recordExpense(
			db,
			memoryFiles(),
			{ spentOn, amountCents, categoryId, payee: 'Target', lines: [], userId: null },
			{ timeZone: 'UTC' }
		);
	const t = new Date();
	const old = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 15));
	await spend(old.toISOString().slice(0, 10), 9900);
	await spend('', 1250);
	rmSync(dir, { recursive: true, force: true });
	expect(await run()).toMatchObject({
		netCents: -1250,
		netText: '-$12.50'
	});
});

describe('business time zone near a month boundary', () => {
	afterEach(() => vi.useRealTimers());

	it('uses the business month, not the UTC month', async () => {
		await updateSettings(db, {
			businessName: 'Sam Bakes',
			currency: 'USD',
			timezone: 'America/Los_Angeles'
		});
		// 2026-12-01T03:00Z is still Nov 30 in Los Angeles.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-01T03:00:00Z'));
		const categoryId = (await listExpenseCategories(db))[0].id;
		const dir = mkdtempSync(join(tmpdir(), 'home-tz-'));
		const spend = async (spentOn: string, amountCents: number) =>
			await recordExpense(
				db,
				memoryFiles(),
				{ spentOn, amountCents, categoryId, payee: 'Target', lines: [], userId: null },
				{ timeZone: 'America/Los_Angeles' }
			);
		await spend('2026-11-30', 700);
		await spend('2026-11-02', 300);
		// Dec 1 has not started in the business zone, so it cannot be entered yet.
		await expect(spend('2026-12-01', 5000)).rejects.toThrow();
		rmSync(dir, { recursive: true, force: true });
		expect(await run()).toMatchObject({ netCents: -1000, netText: '-$10.00' });
	});
});

it('lists products with stock under ready to sell', async () => {
	const a = await createProduct(db, {
		name: 'Brownie',
		priceCents: 100,
		taxable: true,
		forSale: true
	});
	const b = await createProduct(db, {
		name: 'Cookie',
		priceCents: 100,
		taxable: true,
		forSale: true
	});
	await createProduct(db, { name: 'Empty', priceCents: 100, taxable: true, forSale: true });
	expect((await run()).readyToSell).toEqual([]);
	await addStockByHand(db, {
		productId: b.id,
		qty: 8,
		unitCostCents: 5,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	await freeze(db, { productId: b.id, qty: 4, occurredAt: 2, userId: null });
	await addStockByHand(db, {
		productId: a.id,
		qty: 3,
		unitCostCents: 5,
		frozen: false,
		occurredAt: 1,
		userId: null
	});
	expect((await run()).readyToSell).toEqual([
		{ id: a.id, text: 'Brownie - 3 fresh', needsCount: false },
		{ id: b.id, text: 'Cookie - 4 fresh · 4 frozen', needsCount: false }
	]);
});

it('ready to sell marks a product that needs a count', async () => {
	const a = await createProduct(db, {
		name: 'Brownie',
		priceCents: 100,
		taxable: true,
		forSale: true
	});
	const b = await createProduct(db, {
		name: 'Cookie',
		priceCents: 100,
		taxable: true,
		forSale: true
	});
	for (const p of [a, b])
		await addStockByHand(db, {
			productId: p.id,
			qty: 1,
			unitCostCents: 5,
			frozen: false,
			occurredAt: 1,
			userId: null
		});
	// Selling the last two brownies leaves stock below zero, which flags the product.
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: 5,
		eventId: null,
		paymentTypeId: (await listPaymentTypes(db))[0].id,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: a.id, qty: 2, discount: null }],
		userId: null
	});
	expect((await run()).readyToSell).toEqual([
		{ id: a.id, text: 'Brownie - -1 fresh', needsCount: true },
		{ id: b.id, text: 'Cookie - 1 fresh', needsCount: false }
	]);
});

describe('kitchen cards', () => {
	// Friday, Nov 20 2026 at noon UTC.
	const T0 = Date.UTC(2026, 10, 20, 12);
	let recipe: string;

	const stageOf = async (name: string) =>
		(await getRecipe(db, recipe))!.stages.find((s) => s.name === name)!;
	const make = async (stage: string, count: number, location: 'fridge' | 'pantry', at = T0) =>
		await saveSession(db, {
			recipeId: recipe,
			stopStageId: (await stageOf(stage)).id,
			from: { kind: 'scratch', batches: 1 },
			count,
			location,
			links: {},
			occurredAt: at,
			userId: null
		} as SaveInput);

	beforeEach(async () => {
		const flour = (
			await createItem(db, {
				name: 'Flour',
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'g'
			})
		).id;
		// Bulk dough (in batches), then Bake (Finished, 24 cookies a batch).
		recipe = await saveRecipe(
			db,
			recipeDraft({
				name: 'Sugar cookie dough',
				yieldCount: '24',
				stages: [
					stageDraft({ key: 'bulk', name: 'Bulk dough', unit: 'batch' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
				],
				lines: [ingDraft(flour, { amount: '500', stage: 'bulk' })]
			})
		);
	});

	/** A one-stage-before-Bake recipe like the dough, for grouping. */
	const another = async (name: string) =>
		await saveRecipe(
			db,
			recipeDraft({
				name,
				yieldCount: '12',
				stages: [
					stageDraft({ key: 'bulk', name: 'Bulk dough', unit: 'batch' }),
					stageDraft({ key: 'bake', name: 'Bake', unit: 'count', countLabel: 'cookie' })
				]
			})
		);
	const makeOf = async (id: string, at: number) =>
		await saveSession(db, {
			recipeId: id,
			stopStageId: (await getRecipe(db, id))!.stages[0].id,
			from: { kind: 'scratch', batches: 1 },
			count: 1,
			location: 'freezer',
			links: {},
			occurredAt: at,
			userId: null
		} as SaveInput);

	it('in progress lists open non-finished lots, grouped by recipe', async () => {
		await make('Bulk dough', 1.5, 'fridge');
		await make('Bulk dough', 1, 'pantry', T0 + DAY);
		await make('Bake', 24, 'pantry');
		const other = await another('Brownies');
		await makeOf(other, T0 - DAY);
		const data = (await run()) as {
			inProgress: { id: string; text: string; href: string }[];
			inProgressMore: number;
		};
		// The recipe with the oldest lot first; lots oldest first within a row.
		expect(data.inProgress).toEqual([
			{
				id: other,
				text: 'Brownies - 1 batch Bulk dough (Freezer)',
				href: `/make/${other}?back=%2F`
			},
			{
				id: recipe,
				text: 'Sugar cookie dough - 1 1/2 batches Bulk dough (Fridge), 1 batch Bulk dough (Pantry)',
				href: `/make/${recipe}?back=%2F`
			}
		]);
		expect(data.inProgressMore).toBe(0);
	});

	it('in progress shows at most 5 recipes and counts the rest', async () => {
		for (let i = 1; i <= 7; i++) await makeOf(await another(`R${i}`), T0 - (10 - i) * DAY);
		const data = (await run()) as { inProgress: { text: string }[]; inProgressMore: number };
		expect(data.inProgress.map((r) => r.text.split(' - ')[0])).toEqual([
			'R1',
			'R2',
			'R3',
			'R4',
			'R5'
		]);
		expect(data.inProgressMore).toBe(2);
	});

	it('ready to package lists finished lots', async () => {
		await make('Bulk dough', 1, 'fridge');
		await make('Bake', 24, 'pantry');
		await make('Bake', 20, 'pantry', T0 + DAY);
		const data = (await run()) as { readyToPackage: { text: string }[] };
		expect(data.readyToPackage).toEqual([
			{ itemId: (await stageOf('Bake')).outputItem!.id, text: 'Sugar cookie dough - 44 cookies' }
		]);
	});

	it('a dough a product packs is ready to package and still in progress', async () => {
		await make('Bulk dough', 1, 'fridge');
		const dough = (await stageOf('Bulk dough')).outputItem!.id;
		const tub = (
			await createProduct(db, {
				name: 'Dough tub',
				priceCents: 900,
				taxable: false,
				forSale: true
			})
		).id;
		await saveProductLines(db, tub, [
			{ key: 'k1', kind: 'content', itemId: dough, amount: '1', unit: 'batch' }
		]);
		const data = (await run()) as {
			inProgress: { text: string }[];
			readyToPackage: { itemId: string }[];
		};
		expect(data.readyToPackage.map((r) => r.itemId)).toEqual([dough]);
		expect(data.inProgress.map((r) => r.text)).toEqual([
			'Sugar cookie dough - 1 batch Bulk dough (Fridge)'
		]);
	});

	it('running low marks a made item as make', async () => {
		const dough = (await stageOf('Bulk dough')).outputItem!;
		await updateItem(db, dough.id, {
			name: dough.name,
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch',
			minimum: 2
		});
		await createItem(db, {
			name: 'Butter',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb',
			minimum: 4
		});
		const data = (await run()) as {
			runningLowCount: number;
			runningLow: { name: string; action: string; href: string }[];
		};
		expect(data.runningLowCount).toBe(2);
		expect(data.runningLow).toMatchObject([
			{ name: 'Sugar cookie dough - Bulk dough', action: 'make', href: `/make/${recipe}?back=%2F` },
			{ name: 'Butter', action: 'buy', href: '/inventory/shopping' }
		]);
	});

	it('running low links a make line to its item page for a user without Kitchen', async () => {
		const dough = (await stageOf('Bulk dough')).outputItem!;
		await updateItem(db, dough.id, {
			name: dough.name,
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch',
			minimum: 2
		});
		const data = (await runAs(['inventory'])) as {
			runningLow: { name: string; action: string; href: string }[];
		};
		expect(data.runningLow).toMatchObject([
			{ name: 'Sugar cookie dough - Bulk dough', action: 'make', href: `/inventory/${dough.id}` }
		]);
	});

	it('running low puts make lines first so the cap never hides them', async () => {
		const dough = (await stageOf('Bulk dough')).outputItem!;
		await updateItem(db, dough.id, {
			name: dough.name,
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch',
			minimum: 1
		});
		for (const name of ['A', 'B', 'C', 'D', 'E', 'F'])
			await createItem(db, {
				name,
				kind: 'ingredient',
				dimension: 'mass',
				displayUnit: 'lb',
				minimum: 1
			});
		const data = (await run()) as {
			runningLowCount: number;
			runningLowMore: number;
			runningLow: { name: string; action: string }[];
		};
		expect(data.runningLowCount).toBe(7);
		expect(data.runningLow.map((l) => l.name)).toEqual([
			'Sugar cookie dough - Bulk dough',
			'A',
			'B',
			'C',
			'D'
		]);
		expect(data.runningLowMore).toBe(2);
	});
});

it("this month's sales exclude tax and voided sales", async () => {
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 1000,
		taxable: true,
		forSale: true
	});
	const card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
	const sell = async (occurredAt: number) =>
		await recordSale(db, {
			id: crypto.randomUUID(),
			occurredAt,
			eventId: null,
			paymentTypeId: card,
			saleDiscount: null,
			lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
			userId: null
		});
	// No tax set up: set a store rate so the sale carries some.
	await updateSettings(db, {
		businessName: 'Sam Bakes',
		currency: 'USD',
		timezone: 'UTC',
		taxMode: 'added',
		taxRateBps: 1000
	});
	const live = await sell(Date.now());
	expect(live.taxCents).toBe(100);
	expect(live.totalCents).toBe(1100);
	const voided = await sell(Date.now());
	await voidSale(db, voided.id, 'Mistake', Date.now());
	const t = new Date();
	await sell(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 15, 12));
	expect(await run()).toMatchObject({
		salesCents: 1000,
		salesText: '$10.00',
		netCents: 1000
	});
});

it('rounds a fractional cost before formatting Gross profit (a pack of 12 for $10)', async () => {
	const p = await createProduct(db, {
		name: 'Cookie',
		priceCents: 300,
		taxable: false,
		forSale: true
	});
	await addStockByHand(db, {
		productId: p.id,
		qty: 12,
		unitCostCents: 1000 / 12,
		frozen: false,
		occurredAt: Date.now() - 1000,
		userId: null
	});
	const card = (await listPaymentTypes(db)).find((t) => t.label === 'Card')!.id;
	await recordSale(db, {
		id: crypto.randomUUID(),
		occurredAt: Date.now(),
		eventId: null,
		paymentTypeId: card,
		saleDiscount: null,
		lines: [{ kind: 'product', productId: p.id, qty: 1, discount: null }],
		userId: null
	});
	// 300 - 83.333 = 216.667, shown as $2.17 (as on Reports).
	expect(await run()).toMatchObject({
		salesCents: 300,
		grossProfitCents: 217,
		grossProfitText: '$2.17'
	});
});

describe('order money on Home', () => {
	const todayIso = () => new Date().toISOString().slice(0, 10);
	const mkOrder = async () =>
		await createOrder(
			db,
			{
				customer: { name: 'Ana' },
				dueDate: todayIso(),
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'custom',
						description: 'Cake',
						qty: 1,
						priceCents: 8000,
						recipeId: null,
						taxable: false,
						discount: null
					}
				],
				status: 'confirmed'
			},
			null,
			Date.now()
		);

	it('Net includes order payments', async () => {
		const o = await mkOrder();
		await recordPayment(db, {
			orderId: o.id,
			kind: 'deposit',
			amountCents: 5000,
			paymentTypeId: (await listPaymentTypes(db))[0].id,
			paidOn: todayIso(),
			userId: null,
			now: Date.now()
		});
		expect(await run()).toMatchObject({ netCents: 5000, netText: '$50.00', salesCents: 0 });
	});

	it('Sales includes orders picked up this month', async () => {
		const o = await mkOrder();
		await pickUpOrder(db, o.id, null, Date.now());
		expect(await run()).toMatchObject({ salesCents: 8000, salesText: '$80.00' });
	});

	it('links to this month in Reports', async () => {
		expect(await run()).toMatchObject({
			reportsHref: `/reports?p=month&d=${todayIso()}`
		});
	});
});

describe('orders due and upcoming events', () => {
	const mk = async (name: string, dueDate: string, dueTime: string | null = null) =>
		await createOrder(
			db,
			{
				customer: { name },
				dueDate,
				dueTime,
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'custom',
						description: 'Cake',
						qty: 1,
						priceCents: 2500,
						recipeId: null,
						taxable: false,
						discount: null
					}
				]
			},
			null,
			1
		);

	it('lists open orders soonest first, capped at 5, with the balance', async () => {
		for (let i = 0; i < 6; i++) await mk(`C${i}`, `2099-01-0${6 - i}`);
		const done = await mk('Done', '2099-01-01');
		await setStatusByHand(db, done.id, 'ready');
		const data = (await run()) as {
			ordersDue: { title: string; balanceText: string; href: string; dueText: string }[];
			ordersDueMore: number;
		};
		expect(data.ordersDue.map((o) => o.title)).toEqual([
			'#6 C5',
			'#7 Done',
			'#5 C4',
			'#4 C3',
			'#3 C2'
		]);
		expect(data.ordersDueMore).toBe(2);
		expect(data.ordersDue[2]).toMatchObject({ balanceText: '$25.00 due' });
	});

	it('reads an overpaid order as Overpaid', async () => {
		const o = await mk('Ana', '2099-01-01');
		await recordPayment(db, {
			orderId: o.id,
			kind: 'payment',
			amountCents: 4000,
			paymentTypeId: (await listPaymentTypes(db))[0].id,
			userId: null,
			now: Date.now()
		});
		const data = (await run()) as { ordersDue: { balanceText: string }[] };
		expect(data.ordersDue[0].balanceText).toBe('Overpaid $15.00');
	});

	it('lists the next 2 events, none in the past', async () => {
		await createEvent(db, { name: 'Old', date: '2000-01-01' });
		await createEvent(db, { name: 'B', date: '2099-02-01' });
		await createEvent(db, { name: 'A', date: '2099-01-01' });
		await createEvent(db, { name: 'C', date: '2099-03-01' });
		const data = (await run()) as { upcoming: { name: string; dateText: string }[] };
		expect(data.upcoming.map((e) => e.name)).toEqual(['A', 'B']);
		expect(data.upcoming[0].dateText).toBe('Thu Jan 1');
	});

	it('shows items short for confirmed orders in Running low', async () => {
		const flour = await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'g'
		});
		const r = await saveRecipe(
			db,
			recipeDraft({
				yieldCount: '30',
				stages: [stageDraft({ unit: 'count', countLabel: 'cookie' })],
				lines: [ingDraft(flour.id, { amount: '600' })]
			})
		);
		const made = (await getRecipe(db, r))!.stages.find((s) => s.outputItem)!.outputItem!.id;
		const p = await createProduct(db, {
			name: 'Cookie',
			priceCents: 300,
			taxable: false,
			forSale: true
		});
		await saveProductLines(db, p.id, [
			{ key: 'k', kind: 'content', itemId: made, amount: '1', unit: 'each' }
		]);
		await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2099-01-01',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [{ kind: 'product', productId: p.id, qty: 30, discount: null }],
				status: 'confirmed'
			},
			null,
			1
		);
		const data = (await run()) as {
			runningLow: { name: string; forOrders?: string; href: string }[];
			runningLowCount: number;
		};
		expect(data.runningLowCount).toBe(1);
		expect(data.runningLow[0]).toMatchObject({ name: 'Flour', href: '/inventory/shopping' });
		// The order's name (a customer) is shown only to a user with Orders.
		const named = (await runAs(['inventory', 'orders'])) as { runningLow: { shortText: string }[] };
		expect(named.runningLow[0].shortText).toContain('Jane Doe');
		const unnamed = (await runAs(['inventory'])) as { runningLow: { shortText: string }[] };
		expect(unnamed.runningLow[0].shortText).not.toContain('Jane');
		expect(unnamed.runningLow[0].shortText).toMatch(/^short .+ for an order$/);
	});
});

describe('backup warnings', () => {
	const warnings = async () => ((await run()) as { backupWarnings: string[] }).backupWarnings;
	const addOwner = async (createdAt: number) =>
		await db
			.insert(users)
			.values({
				id: 'u1',
				username: 'owner',
				displayName: 'Owner',
				areas: JSON.stringify([...AREAS]),
				passwordHash: 'x',
				createdAt
			})
			.run();

	it('has no warnings after a fresh successful backup', async () => {
		await addOwner(Date.now() - 10 * DAY);
		writeState({ lastSuccessAt: Date.now() - 1000, lastSuccessName: 'a.zip' });
		expect(await warnings()).toEqual([]);
	});

	it('has no warnings before any owner exists', async () => {
		expect(await warnings()).toEqual([]);
	});

	it("warns when backups haven't run in over 48 hours", async () => {
		await addOwner(Date.now() - 10 * DAY);
		writeState({ lastSuccessAt: Date.UTC(2020, 0, 5, 12) });
		expect(await warnings()).toEqual(["Backups haven't run since Jan 5, 2020"]);
	});

	it('warns when no backup ever ran and the owner is over 48 hours old', async () => {
		await addOwner(Date.now() - 3 * DAY);
		expect(await warnings()).toEqual(["Backups haven't run yet"]);
	});

	it('does not warn about no backup for a brand-new owner', async () => {
		await addOwner(Date.now() - 3_600_000);
		expect(await warnings()).toEqual([]);
	});

	it('warns when the last backup failed, until a later one succeeds', async () => {
		await addOwner(Date.now() - 10 * DAY);
		const now = Date.now();
		writeState({ lastSuccessAt: now - 5000, lastFailureAt: now - 1000, lastFailure: 'disk full' });
		expect(await warnings()).toEqual(['Last backup failed: disk full']);
		writeState({ lastSuccessAt: now });
		expect(await warnings()).toEqual([]);
	});

	it('warns when the NAS copy failed, only if a copy folder is set', async () => {
		await addOwner(Date.now() - 10 * DAY);
		writeState({ lastSuccessAt: Date.now(), copyOk: false, copyError: 'no space' });
		expect(await warnings()).toEqual([]);
		process.env.BACKUP_COPY_DIR = join(dataDir, 'nas');
		expect(await warnings()).toEqual(["Couldn't copy the backup to your NAS"]);
	});

	it('warns when the backup before the last update failed', async () => {
		await addOwner(Date.now() - 10 * DAY);
		writeState({ lastSuccessAt: Date.now(), beforeUpdateFailure: 'disk full' });
		expect(await warnings()).toEqual(['The backup before the last update failed: disk full']);
	});

	it('tells a failed before-update backup once, not also as the last backup failing', async () => {
		await addOwner(Date.now() - 10 * DAY);
		const now = Date.now();
		writeState({
			lastSuccessAt: now - 5000,
			lastFailureAt: now - 1000,
			lastFailure: 'disk full',
			beforeUpdateFailure: 'disk full'
		});
		expect(await warnings()).toEqual(['The backup before the last update failed: disk full']);
	});

	it('warns, rather than failing, when the backup state file is unreadable', async () => {
		await addOwner(Date.now() - 10 * DAY);
		mkdirSync(join(dataDir, 'backups'), { recursive: true });
		writeFileSync(join(dataDir, 'backups', 'state.json'), '{ not json');
		expect(await warnings()).toEqual(['Backup state file is unreadable']);
		expect(readFileSync(join(dataDir, 'backups', 'state.json'), 'utf8')).toBe('{ not json');
	});
});

describe('a user with only some areas', () => {
	beforeEach(async () => {
		await createItem(db, {
			name: 'Flour',
			kind: 'ingredient',
			dimension: 'mass',
			displayUnit: 'lb',
			minimum: 10
		});
		await createProduct(db, { name: 'Cookie', priceCents: 300, taxable: false, forSale: true });
		await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2099-12-01',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'product',
						productId: (await db.select().from(products).get())!.id,
						qty: 1,
						discount: null
					}
				]
			},
			null,
			Date.now()
		);
		writeState({ lastFailureAt: 1, lastFailure: 'disk full' });
	});

	it('Kitchen only: no orders, running low, backups or money, and Make and Package buttons', async () => {
		const all = await run();
		expect((all.ordersDue as unknown[]).length).toBe(1);
		expect(all.runningLowCount).toBe(1);
		expect((all.backupWarnings as string[]).length).toBeGreaterThan(0);
		expect(all.quick).toEqual([
			{ href: '/sell', label: 'New sale' },
			{ href: '/expenses/new', label: 'Add expense' },
			{ href: '/make', label: 'Make' },
			{ href: '/package', label: 'Package' },
			{ href: '/orders/new', label: 'New order' }
		]);

		const data = await runAs(['kitchen']);
		expect(data).toMatchObject({
			ordersDue: [],
			ordersDueMore: 0,
			upcoming: [],
			runningLow: [],
			runningLowCount: 0,
			runningLowMore: 0,
			backupWarnings: [],
			show: { orders: false, kitchen: true, inventory: false, money: false, admin: false },
			quick: [
				{ href: '/make', label: 'Make' },
				{ href: '/package', label: 'Package' }
			]
		});
	});

	it('Admin only: backup warnings and nothing else', async () => {
		const data = await runAs(['admin']);
		expect((data.backupWarnings as string[]).length).toBeGreaterThan(0);
		expect(data.quick).toEqual([]);
	});
});

describe('cards a user cannot see', () => {
	beforeEach(() => {
		vi.mocked(stockByProduct).mockClear();
		vi.mocked(heldByProduct).mockClear();
	});
	it('skips the product stock queries without Kitchen', async () => {
		await runAs(['money']);
		expect(stockByProduct).not.toHaveBeenCalled();
		expect(heldByProduct).not.toHaveBeenCalled();
	});
	it('runs them with Kitchen', async () => {
		await runAs(['kitchen']);
		expect(stockByProduct).toHaveBeenCalled();
		expect(heldByProduct).toHaveBeenCalled();
	});
});
