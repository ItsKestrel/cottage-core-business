import { AREAS } from '../../src/lib/areas';
import { addExpenseCategory, listExpenseCategories } from '../../src/lib/core/expenses/categories';
import { createUser, disableUser, setPin } from '../../src/lib/server/users';
import { getUser, listUsers } from '../../src/lib/core/users';
import {
	archivePaymentType,
	archiveSavedDiscount,
	listPaymentTypes,
	saveSavedDiscount,
	savePaymentType
} from '../../src/lib/core/selling/setup';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as sellingLoad } from '../../src/routes/(app)/settings/selling/+page.server';
import { load as payBackendLoad } from '../../src/routes/(app)/settings/payment-types/page.backend';
import { load as discLoad } from '../../src/routes/(app)/settings/discounts/+page.server';
import { load as catLoad } from '../../src/routes/(app)/settings/categories/+page.server';
import {
	actions as usersActions,
	load as usersLoad
} from '../../src/routes/(app)/settings/users/+page.server';
import { openDb, type AppDb } from '../../src/lib/server/db';
import { testEvent } from './helpers/event';

type Item = { id: string; name: string; detail: string };
type ListData = { items: Item[]; archived: Item[]; selected: string | null; adding: boolean };
const call = async (load: unknown, path: string) =>
	(await (load as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost${path}`)
	})) as ListData;

const payLoad = (e: { url: URL }) =>
	payBackendLoad(testEvent({ db, url: e.url.href, routeId: '/(app)/settings/payment-types' }));

beforeEach(async () => {
	db = openDb(':memory:');
});

describe('settings list pages', () => {
	it('/settings/selling redirects 308 to /settings/payment-types', async () => {
		let thrown: unknown;
		try {
			await call(sellingLoad, '/settings/selling');
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toMatchObject({ status: 308, location: '/settings/payment-types' });
	});

	it('payment types list active items in order with a cash detail, and archived apart', async () => {
		const zelle = await savePaymentType(db, { label: 'Zelle', isCash: false });
		await archivePaymentType(db, zelle.id);
		const d = await call(payLoad, '/settings/payment-types');
		const live = await listPaymentTypes(db);
		expect(d.items.map((i) => i.id)).toEqual(live.map((p) => p.id));
		const cash = live.find((p) => p.isCash)!;
		expect(d.items.find((i) => i.id === cash.id)).toMatchObject({
			name: cash.label,
			detail: 'counts change'
		});
		const card = live.find((p) => !p.isCash)!;
		expect(d.items.find((i) => i.id === card.id)!.detail).toBe('');
		expect(d.archived.map((i) => i.name)).toEqual(['Zelle']);
		expect(d.selected).toBeNull();
		expect(d.adding).toBe(false);
	});

	it('discounts show 10% or $2.00 as the detail', async () => {
		await saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		await saveSavedDiscount(db, { label: 'Coupon', kind: 'amount', value: 200 });
		const d = await call(discLoad, '/settings/discounts');
		expect(d.items.map((i) => [i.name, i.detail])).toEqual([
			['Regulars', '10%'],
			['Coupon', '$2.00']
		]);
	});

	it('?item=<unknown> and ?item=<archived> give selected null', async () => {
		const zelle = await savePaymentType(db, { label: 'Zelle', isCash: false });
		await archivePaymentType(db, zelle.id);
		expect((await call(payLoad, '/settings/payment-types?item=nope')).selected).toBeNull();
		expect((await call(payLoad, `/settings/payment-types?item=${zelle.id}`)).selected).toBeNull();
		const live = (await listPaymentTypes(db))[0];
		expect((await call(payLoad, `/settings/payment-types?item=${live.id}`)).selected).toBe(live.id);

		const gone = await saveSavedDiscount(db, { label: 'Gone', kind: 'percent', value: 500 });
		await archiveSavedDiscount(db, gone.id);
		const kept = await saveSavedDiscount(db, { label: 'Kept', kind: 'percent', value: 500 });
		expect((await call(discLoad, '/settings/discounts?item=nope')).selected).toBeNull();
		expect((await call(discLoad, `/settings/discounts?item=${gone.id}`)).selected).toBeNull();
		expect((await call(discLoad, `/settings/discounts?item=${kept.id}`)).selected).toBe(kept.id);
	});

	it('?add=1 sets adding', async () => {
		expect((await call(payLoad, '/settings/payment-types?add=1')).adding).toBe(true);
		expect((await call(discLoad, '/settings/discounts?add=1')).adding).toBe(true);
		expect((await call(discLoad, '/settings/discounts')).adding).toBe(false);
	});

	it("categories ?item= opens the sheet; the stock category's sheet has no Archive", async () => {
		const all = await listExpenseCategories(db);
		const stock = all.find((c) => c.systemKind)!;
		const plain = await addExpenseCategory(db, 'Classes');
		const d = (await call(catLoad, `/settings/categories?item=${plain.id}`)) as ListData & {
			items: (Item & { canArchive: boolean })[];
		};
		expect(d.selected).toBe(plain.id);
		expect(d.items.find((i) => i.id === plain.id)).toMatchObject({ canArchive: true, detail: '' });
		expect(d.items.find((i) => i.id === stock.id)).toMatchObject({
			canArchive: false,
			detail: 'used for stock purchases'
		});
		expect((await call(catLoad, '/settings/categories?add=1')).adding).toBe(true);
	});

	it("users: disabled users are listed apart; your own row can't be disabled", async () => {
		const me = await createUser(db, {
			username: 'meowner',
			displayName: 'Me',
			password: 'password123',
			areas: [...AREAS]
		});
		const gone = await createUser(db, {
			username: 'goneuser',
			displayName: 'Gone',
			password: 'password123',
			areas: ['selling']
		});
		disableUser(db, gone.id);
		const d = (await (usersLoad as unknown as (e: unknown) => unknown)({
			url: new URL('http://localhost/settings/users'),
			locals: { user: (await listUsers(db)).find((u) => u.id === me.id) }
		})) as ListData & { items: (Item & { canDisable: boolean })[] };
		expect(d.items.find((i) => i.id === me.id)).toMatchObject({
			name: 'Me',
			detail: 'Everything · Admin · No PIN yet',
			areas: 'Everything · Admin',
			canDisable: false
		});
		await setPin(db, me.id, '1234');
		const after = (await (usersLoad as unknown as (e: unknown) => unknown)({
			url: new URL('http://localhost/settings/users'),
			locals: { user: (await listUsers(db)).find((u) => u.id === me.id) }
		})) as ListData;
		expect(after.items.find((i) => i.id === me.id)!.detail).toBe('Everything · Admin');
		expect(d.items.some((i) => i.id === gone.id)).toBe(false);
		expect(d.archived.map((i) => i.name)).toEqual(['Gone']);
	});

	it('users: a failed setAreas returns the error and the posted list; a good one saves', async () => {
		const me = await createUser(db, {
			username: 'meowner',
			displayName: 'Me',
			password: 'password123',
			areas: ['selling', 'admin']
		});
		const post = (userId: string, areas: string[]) => {
			const fd = new FormData();
			fd.set('userId', userId);
			for (const a of areas) fd.append('areas', a);
			return (usersActions.setAreas as unknown as (e: unknown) => Promise<unknown>)({
				request: { formData: async () => fd }
			});
		};
		expect(await post(me.id, ['selling'])).toMatchObject({
			status: 400,
			data: {
				action: 'setAreas',
				id: me.id,
				fields: { areas: 'Someone else needs Admin first.' },
				values: { areas: 'selling' }
			}
		});
		expect(await post(me.id, [])).toMatchObject({
			status: 400,
			data: { fields: { areas: 'Tick at least one area.' }, values: { areas: '' } }
		});
		expect(await post(me.id, ['admin', 'kitchen'])).toEqual({ success: true });
		expect((await getUser(db, me.id))?.areas).toEqual(['kitchen', 'admin']);
	});
});
