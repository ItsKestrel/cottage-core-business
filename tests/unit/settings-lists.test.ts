import { openDb, type AppDb } from '../../src/lib/server/db';
import {
	archivePaymentType,
	archiveSavedDiscount,
	listPaymentTypes,
	saveSavedDiscount,
	savePaymentType
} from '../../src/lib/server/selling/setup';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { load as sellingLoad } from '../../src/routes/(app)/settings/selling/+page.server';
import { load as payLoad } from '../../src/routes/(app)/settings/payment-types/+page.server';
import { load as discLoad } from '../../src/routes/(app)/settings/discounts/+page.server';

type Item = { id: string; name: string; detail: string };
type ListData = { items: Item[]; archived: Item[]; selected: string | null; adding: boolean };
const call = async (load: unknown, path: string) =>
	(await (load as (e: { url: URL }) => unknown)({
		url: new URL(`http://localhost${path}`)
	})) as ListData;

beforeEach(() => {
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
		const zelle = savePaymentType(db, { label: 'Zelle', isCash: false });
		archivePaymentType(db, zelle.id);
		const d = await call(payLoad, '/settings/payment-types');
		const live = listPaymentTypes(db);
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
		saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		saveSavedDiscount(db, { label: 'Coupon', kind: 'amount', value: 200 });
		const d = await call(discLoad, '/settings/discounts');
		expect(d.items.map((i) => [i.name, i.detail])).toEqual([
			['Regulars', '10%'],
			['Coupon', '$2.00']
		]);
	});

	it('?item=<unknown> and ?item=<archived> give selected null', async () => {
		const zelle = savePaymentType(db, { label: 'Zelle', isCash: false });
		archivePaymentType(db, zelle.id);
		expect((await call(payLoad, '/settings/payment-types?item=nope')).selected).toBeNull();
		expect((await call(payLoad, `/settings/payment-types?item=${zelle.id}`)).selected).toBeNull();
		const live = listPaymentTypes(db)[0];
		expect((await call(payLoad, `/settings/payment-types?item=${live.id}`)).selected).toBe(live.id);

		const gone = saveSavedDiscount(db, { label: 'Gone', kind: 'percent', value: 500 });
		archiveSavedDiscount(db, gone.id);
		const kept = saveSavedDiscount(db, { label: 'Kept', kind: 'percent', value: 500 });
		expect((await call(discLoad, '/settings/discounts?item=nope')).selected).toBeNull();
		expect((await call(discLoad, `/settings/discounts?item=${gone.id}`)).selected).toBeNull();
		expect((await call(discLoad, `/settings/discounts?item=${kept.id}`)).selected).toBe(kept.id);
	});

	it('?add=1 sets adding', async () => {
		expect((await call(payLoad, '/settings/payment-types?add=1')).adding).toBe(true);
		expect((await call(discLoad, '/settings/discounts?add=1')).adding).toBe(true);
		expect((await call(discLoad, '/settings/discounts')).adding).toBe(false);
	});
});
