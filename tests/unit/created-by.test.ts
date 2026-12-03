import { openDb, type AppDb } from '../../src/lib/server/db';
import { createOwner, createUser } from '../../src/lib/server/users';
import { listExpenseCategories } from '../../src/lib/server/expenses/categories';
import { recordExpense } from '../../src/lib/server/expenses/expenses';
import { createItem } from '../../src/lib/server/inventory/items';
import { createLot } from '../../src/lib/server/kitchen/lots';
import { createOrder } from '../../src/lib/server/orders/orders';
import { saveRecipe } from '../../src/lib/server/recipes/recipes';
import { makeSessions } from '../../src/lib/server/db/schema';
import { updateSettings } from '../../src/lib/server/settings';
import { eq } from 'drizzle-orm';
import { insertSession, recipeDraft } from './recipe-fixtures';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as sessionList } from '../../src/routes/(app)/sessions/+page.server';
import { load as sessionPage } from '../../src/routes/(app)/sessions/[id]/+page.server';
import { load as expenseList } from '../../src/routes/(app)/expenses/+page.server';
import { load as expensePage } from '../../src/routes/(app)/expenses/[id]/+page.server';
import { load as orderList } from '../../src/routes/(app)/orders/+page.server';
import { load as orderPage } from '../../src/routes/(app)/orders/[id]/+page.server';
import { load as itemPage } from '../../src/routes/(app)/inventory/[id]/+page.server';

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
	updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
	recipeId = saveRecipe(db, recipeDraft());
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
		const id = insertSession(db, recipeId);
		db.update(makeSessions).set({ createdBy: ana }).where(eq(makeSessions.id, id)).run();
		const page = await (sessionPage as unknown as Fn)({ params: { id } });
		expect(page.session.byName).toBe('Ana Baker');
		const solo = await (sessionList as unknown as Fn)({});
		expect(solo.showBy).toBe(false);
		await addUser();
		const list = await (sessionList as unknown as Fn)({});
		expect(list.showBy).toBe(true);
		expect(list.entries[0].byName).toBe('Ana Baker');
	});

	it('a record with no creator has no name', async () => {
		const id = insertSession(db, recipeId);
		const page = await (sessionPage as unknown as Fn)({ params: { id } });
		expect(page.session.byName).toBeNull();
	});

	it('an expense has byName on the page and the list rows', async () => {
		const u = await addUser();
		const cat = listExpenseCategories(db)[0].id;
		const e = recordExpense(
			db,
			{
				spentOn: '2026-12-01',
				amountCents: 500,
				categoryId: cat,
				payee: 'Shop',
				lines: [],
				receipt: null,
				userId: u.id
			},
			{ timeZone: 'UTC', receiptsDir: '.' }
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
		const o = createOrder(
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
		const dough = createItem(db, {
			name: 'Dough',
			kind: 'made',
			dimension: 'batch',
			displayUnit: 'batch'
		}).id;
		const sessionId = insertSession(db, recipeId);
		createLot(db, {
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
		const page = await (itemPage as unknown as Fn)({
			params: { id: dough },
			url: new URL('http://localhost/inventory/' + dough),
			cookies
		});
		expect(page.made.lots[0].byName).toBe('Cook One');
	});
});
