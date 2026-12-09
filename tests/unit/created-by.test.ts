import { createOwner, createUser } from '../../src/lib/server/users';
import { listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { recordExpense } from '../../src/lib/core/expenses/expenses';
import { createItem } from '../../src/lib/core/inventory/items';
import { createLot } from '../../src/lib/core/kitchen/lots';
import { createOrder } from '../../src/lib/core/orders/orders';
import { saveRecipe } from '../../src/lib/core/recipes/recipes';
import { makeSessions } from '../../src/lib/core/db/schema';
import { updateSettings } from '../../src/lib/core/settings';
import { eq } from 'drizzle-orm';
import { insertSession, recipeDraft } from './recipe-fixtures';
import { testEvent } from './helpers/event';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as sessionList } from '../../src/routes/(app)/sessions/page.backend';
import { load as sessionPage } from '../../src/routes/(app)/sessions/[id]/page.backend';
import { load as expenseList } from '../../src/routes/(app)/expenses/+page.server';
import { load as expensePage } from '../../src/routes/(app)/expenses/[id]/+page.server';
import { load as orderList } from '../../src/routes/(app)/orders/+page.server';
import { load as orderPage } from '../../src/routes/(app)/orders/[id]/+page.server';
import { load as itemPage } from '../../src/routes/(app)/inventory/[id]/page.backend';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { memoryFiles } from './helpers/memory-files';

type Fn = (e: unknown) => any;
const NOW = Date.UTC(2026, 11, 1, 15);
const cookies = { get: () => undefined, delete: () => {}, set: () => {} };

let ana: string;
let recipeId: string;

beforeEach(async () => {
	db = openDb(':memory:');
	ana = (
		await createOwner(db, {
			username: 'ana',
			displayName: 'Ana Baker',
			password: 'password123',
			pin: '1234',
			businessName: 'B',
			currency: 'USD',
			timezone: 'UTC'
		})
	).id;
	await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	recipeId = await saveRecipe(db, recipeDraft());
});

const addUser = () =>
	createUser(db, {
		username: 'cook1',
		displayName: 'Cook One',
		password: 'password123',
		areas: ['kitchen']
	});

describe('who made it', () => {
	it('a make session has byName on the page and in the list rows', async () => {
		const id = await insertSession(db, recipeId);
		await db.update(makeSessions).set({ createdBy: ana }).where(eq(makeSessions.id, id)).run();
		const page = await (sessionPage as unknown as Fn)(
			testEvent({ db, url: `/sessions/${id}`, params: { id } })
		);
		expect(page.session.byName).toBe('Ana Baker');
		const solo = await (sessionList as unknown as Fn)(testEvent({ db, url: '/sessions' }));
		expect(solo.showBy).toBe(false);
		await addUser();
		const list = await (sessionList as unknown as Fn)(testEvent({ db, url: '/sessions' }));
		expect(list.showBy).toBe(true);
		expect(list.entries[0].byName).toBe('Ana Baker');
	});

	it('a record with no creator has no name', async () => {
		const id = await insertSession(db, recipeId);
		const page = await (sessionPage as unknown as Fn)(
			testEvent({ db, url: `/sessions/${id}`, params: { id } })
		);
		expect(page.session.byName).toBeNull();
	});

	it('an expense has byName on the page and the list rows', async () => {
		const u = await addUser();
		const cat = (await listExpenseCategories(db))[0].id;
		const e = await recordExpense(
			db,
			memoryFiles(),
			{
				spentOn: '2026-12-01',
				amountCents: 500,
				categoryId: cat,
				payee: 'Shop',
				lines: [],
				receipt: null,
				userId: u.id
			},
			{ timeZone: 'UTC' }
		);
		const page = await (expensePage as unknown as Fn)({
			params: { id: e.id },
			url: new URL('http://localhost/expenses/' + e.id)
		});
		expect(page.byName).toBe('Cook One');
		const list = await (expenseList as unknown as Fn)({
			url: new URL('http://localhost/expenses?p=month&d=2026-12-01')
		});
		expect(list.showBy).toBe(true);
		expect(list.days[0].rows[0].byName).toBe('Cook One');
	});

	it('an order has byName and takenText', async () => {
		const u = await addUser();
		const o = await createOrder(
			db,
			{
				customer: { name: 'Jane Doe' },
				dueDate: '2026-12-13',
				fulfilment: 'pickup',
				discount: null,
				taxRateOverrideBps: null,
				lines: [
					{
						kind: 'custom',
						description: 'Cake',
						qty: 1,
						priceCents: 500,
						recipeId: null,
						taxable: false,
						discount: null
					}
				]
			},
			u.id,
			NOW
		);
		const page = await (orderPage as unknown as Fn)({
			params: { id: o.id },
			url: new URL('http://localhost/orders/' + o.id),
			cookies
		});
		expect(page.order.byName).toBe('Cook One');
		expect(page.order.takenText).toBe('Taken by Cook One on Dec 1');
		const list = await (orderList as unknown as Fn)({ url: new URL('http://localhost/orders') });
		expect(list.showBy).toBe(true);
		expect(list.orders[0].byName).toBe('Cook One');
	});

	it('a lot row has byName', async () => {
		const u = await addUser();
		const dough = (
			await createItem(db, {
				name: 'Dough',
				kind: 'made',
				dimension: 'batch',
				displayUnit: 'batch'
			})
		).id;
		const sessionId = await insertSession(db, recipeId);
		await createLot(db, {
			itemId: dough,
			sessionId,
			madeBase: 1,
			basePerBatch: 1,
			unitLabel: 'batch',
			unitCostCents: 100,
			location: 'fridge',
			kit: false,
			occurredAt: NOW,
			userId: u.id
		});
		const page = await (itemPage as unknown as Fn)(
			testEvent({ db, params: { id: dough }, url: 'http://localhost/inventory/' + dough })
		);
		expect(page.made.lots[0].byName).toBe('Cook One');
	});

	describe('one user, or no creator', () => {
		const expense = async (userId: string | null) =>
			await recordExpense(
				db,
				memoryFiles(),
				{
					spentOn: '2026-12-01',
					amountCents: 500,
					categoryId: (await listExpenseCategories(db))[0].id,
					payee: 'Shop',
					lines: [],
					receipt: null,
					userId
				},
				{ timeZone: 'UTC' }
			);
		const order = async (userId: string | null) =>
			await createOrder(
				db,
				{
					customer: { name: 'Jane Doe' },
					dueDate: '2026-12-13',
					fulfilment: 'pickup',
					discount: null,
					taxRateOverrideBps: null,
					lines: [
						{
							kind: 'custom',
							description: 'Cake',
							qty: 1,
							priceCents: 500,
							recipeId: null,
							taxable: false,
							discount: null
						}
					]
				},
				userId,
				NOW
			);
		const expenses = () =>
			(expenseList as unknown as Fn)({
				url: new URL('http://localhost/expenses?p=month&d=2026-12-01')
			});
		const orders = () => (orderList as unknown as Fn)({ url: new URL('http://localhost/orders') });

		it('the Expenses list hides names with one user', async () => {
			await expense(ana);
			const list = await expenses();
			expect(list.showBy).toBe(false);
		});

		it('the Orders list hides names with one user', async () => {
			await order(ana);
			const list = await orders();
			expect(list.showBy).toBe(false);
		});

		it('an expense with no creator has no name', async () => {
			await addUser();
			const e = await expense(null);
			const page = await (expensePage as unknown as Fn)({
				params: { id: e.id },
				url: new URL('http://localhost/expenses/' + e.id)
			});
			expect(page.byName).toBeNull();
			expect((await expenses()).days[0].rows[0].byName).toBeNull();
		});

		it('an order with no creator has no name', async () => {
			await addUser();
			const o = await order(null);
			const page = await (orderPage as unknown as Fn)({
				params: { id: o.id },
				url: new URL('http://localhost/orders/' + o.id),
				cookies
			});
			expect(page.order.byName).toBeNull();
			expect((await orders()).orders[0].byName).toBeNull();
		});

		it('a lot with no creator has no name', async () => {
			const dough = (
				await createItem(db, {
					name: 'Dough',
					kind: 'made',
					dimension: 'batch',
					displayUnit: 'batch'
				})
			).id;
			await createLot(db, {
				itemId: dough,
				sessionId: await insertSession(db, recipeId),
				madeBase: 1,
				basePerBatch: 1,
				unitLabel: 'batch',
				unitCostCents: 100,
				location: 'fridge',
				kit: false,
				occurredAt: NOW,
				userId: null
			});
			const page = await (itemPage as unknown as Fn)(
				testEvent({ db, params: { id: dough }, url: 'http://localhost/inventory/' + dough })
			);
			expect(page.made.lots[0].byName).toBeNull();
		});
	});
});
