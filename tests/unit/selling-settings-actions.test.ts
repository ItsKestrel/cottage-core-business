import type { CoreDb } from '../../src/lib/core/db/types';
import {
	listPaymentTypes,
	listSavedDiscounts,
	savePaymentType
} from '../../src/lib/core/selling/setup';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as payActions } from '../../src/routes/(app)/settings/payment-types/page.backend';
import { actions as discActions } from '../../src/routes/(app)/settings/discounts/page.backend';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';

type Fn = (e: unknown) => Promise<any>;
const run = (name: string, values: Record<string, string>) => {
	const actions = Object.hasOwn(payActions, name) ? payActions : discActions;
	const url = Object.hasOwn(payActions, name) ? '/settings/payment-types' : '/settings/discounts';
	return (actions as unknown as Record<string, Fn>)[name](
		testEvent({ db, url: `${url}?/${name}`, formData: values })
	);
};

beforeEach(async () => {
	db = await openTestDb();
});

describe('saved discount actions', () => {
	it('adds a saved discount typed as 10%', async () => {
		const r = await run('addDiscount', { label: 'Regulars', amount: '10%' });
		expect(r.ok).toBe(true);
		expect((await listSavedDiscounts(db))[0]).toMatchObject({
			label: 'Regulars',
			kind: 'percent',
			value: 1000
		});
	});
	it('adds one typed as $2.00', async () => {
		await run('addDiscount', { label: 'Coupon', amount: '$2.00' });
		expect((await listSavedDiscounts(db))[0]).toMatchObject({ kind: 'amount', value: 200 });
	});
	it('adds one typed as a bare 2.5 as $2.50', async () => {
		await run('addDiscount', { label: 'Bare', amount: '2.5' });
		expect((await listSavedDiscounts(db))[0]).toMatchObject({ kind: 'amount', value: 250 });
	});
	it('refuses "ten"', async () => {
		const r = await run('addDiscount', { label: 'Bad', amount: 'ten' });
		expect(r.status).toBe(400);
		expect(r.data.fields.amount).toBe('Enter an amount like 10% or $2.00');
		expect(await listSavedDiscounts(db)).toHaveLength(0);
	});
});

describe('payment type actions', () => {
	it('archives a payment type', async () => {
		const extra = await savePaymentType(db, { label: 'Zelle', isCash: false });
		const r = await run('archivePayment', { id: extra.id });
		expect(r.ok).toBe(true);
		expect((await listPaymentTypes(db)).map((p) => p.label)).not.toContain('Zelle');
	});
	it('refuses to archive the last live payment type', async () => {
		const live = await listPaymentTypes(db);
		for (const p of live.slice(1)) await run('archivePayment', { id: p.id });
		const r = await run('archivePayment', { id: live[0].id });
		expect(r.status).toBe(400);
		expect(r.data.fields.paymentType).toBe('Keep at least one payment type');
		expect(await listPaymentTypes(db)).toHaveLength(1);
	});
});
