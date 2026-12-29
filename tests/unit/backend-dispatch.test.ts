// What /api/load and /api/action do once access is decided, as any host can run it.
import { parse } from 'devalue';
import { dispatchAction, dispatchLoad, type MakeEvent } from '../../src/lib/backend/dispatch';
import { listPaymentTypes } from '../../src/lib/core/selling/setup';
import type { CoreDb } from '../../src/lib/core/db/types';
import { openTestDb } from './helpers/db';
import { testEvent } from './helpers/event';

let db: CoreDb;
beforeEach(async () => {
	db = await openTestDb();
});

const at = (path: string) => new URL(path, 'http://localhost');
const make: MakeEvent = (routeId, params, target, isDataRequest) =>
	testEvent({ db, url: target.href, routeId, params, isDataRequest });
const form = (fields: Record<string, string>) => async () => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) fd.set(k, v);
	return fd;
};
const labels = async () => (await listPaymentTypes(db)).map((p) => p.label);

it('loads a page by its key', async () => {
	const r = await dispatchLoad(
		'page:/(app)/settings/payment-types',
		at('/settings/payment-types'),
		true,
		make
	);
	if (r.type !== 'data') throw new Error(r.type);
	expect(parse(r.data).items.map((i: { id: string }) => i.id)).toEqual(
		(await listPaymentTypes(db)).map((p) => p.id)
	);
});

it('refuses a key that belongs to another page', async () => {
	const r = await dispatchLoad('page:/(app)/reports', at('/orders'), true, make);
	expect(r).toMatchObject({ type: 'error', status: 404 });
});

it('runs a named action', async () => {
	const r = await dispatchAction(
		at('/settings/payment-types?/addPayment'),
		form({ label: 'Barter' }),
		make
	);
	expect(r).toMatchObject({ type: 'success', location: '/settings/payment-types' });
	expect(await labels()).toContain('Barter');
});

it('an unreadable form is a 400, and the action does not run', async () => {
	const before = await labels();
	const r = await dispatchAction(
		at('/settings/payment-types?/addPayment'),
		() => Promise.reject(new TypeError('bad body')),
		make
	);
	expect(r).toMatchObject({ type: 'error', status: 400, location: '/settings/payment-types' });
	expect(await labels()).toEqual(before);
});
