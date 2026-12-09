import { isRedirect } from '@sveltejs/kit';
import type { CoreDb } from '../../src/lib/core/db/types';
import { createEvent, getEvent, listEvents } from '../../src/lib/core/events/events';
import { addSupply, listSupplies } from '../../src/lib/core/events/supplies';
import { createItem, getItem } from '../../src/lib/core/inventory/items';
import { recordOpening } from '../../src/lib/core/inventory/ledger';
import { updateSettings } from '../../src/lib/core/settings';
import { todayYmd } from '../../src/lib/dates';
import { addDays } from '../../src/lib/month-grid';

let db: CoreDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import { actions as newActions } from '../../src/routes/(app)/events/new/+page.server';
import {
	actions as pageActions,
	load as pageLoad
} from '../../src/routes/(app)/events/[id]/+page.server';
import { actions as editActions } from '../../src/routes/(app)/events/[id]/edit/+page.server';
import { openTestDb } from './helpers/db';

type Fn = (e: unknown) => Promise<any>;
const post = (fn: unknown, values: Record<string, string>, id?: string) => {
	const fd = new FormData();
	for (const [k, v] of Object.entries(values)) fd.set(k, v);
	return (fn as Fn)({
		request: new Request('http://localhost/events', { method: 'POST', body: fd }),
		params: { id }
	});
};
const redirected = async (p: Promise<unknown>) => {
	try {
		await p;
	} catch (e) {
		if (isRedirect(e)) return e.location;
		throw e;
	}
	throw new Error('did not redirect');
};

beforeEach(async () => {
	db = await openTestDb();
});

describe('event actions', () => {
	it('creates an event with a 6.5% override', async () => {
		await redirected(
			post(newActions.default, {
				name: 'Farmers market',
				date: '2026-05-02',
				startTime: '08:00',
				endTime: '13:00',
				boothFee: '$25',
				taxRatePercent: '6.5'
			})
		);
		const e = [...(await listEvents(db, new Date('2026-01-01'))).upcoming][0];
		expect(e).toMatchObject({ name: 'Farmers market', taxRateBps: 650, boothFeeCents: 2500 });
	});

	it('refuses an end before the start', async () => {
		const r = await post(newActions.default, {
			name: 'Fair',
			date: '2026-05-02',
			startTime: '13:00',
			endTime: '08:00'
		});
		expect(r.status).toBe(400);
		expect(r.data.fields.endTime).toBe('End must be after start');
		expect((await listEvents(db, new Date('2026-01-01'))).upcoming).toHaveLength(0);
	});

	it('refuses a tax rate over 25% and a blank name', async () => {
		const r = await post(newActions.default, { name: ' ', date: '', taxRatePercent: '30' });
		expect(r.data.fields).toMatchObject({
			name: 'Enter a name',
			date: 'Enter a date',
			taxRate: 'Tax rate must be 0 to 25%'
		});
	});

	it('edits and archives', async () => {
		const e = await createEvent(db, { name: 'Old', date: '2026-05-02', taxRateBps: 650 });
		expect(
			await redirected(post(editActions.default, { name: 'New', date: '2026-05-03' }, e.id))
		).toBe(`/events/${e.id}`);
		expect(await getEvent(db, e.id)).toMatchObject({ name: 'New', taxRateBps: null });
		await redirected(Promise.resolve().then(() => post(pageActions.archive, {}, e.id)));
		expect((await getEvent(db, e.id))!.archivedAt).not.toBeNull();
	});
});

describe('supply actions', () => {
	const today = todayYmd('UTC');
	let napkins: string;
	beforeEach(async () => {
		await updateSettings(db, { businessName: 'B', currency: 'USD', timezone: 'UTC' });
		napkins = (await createItem(db, {
			name: 'Napkins',
			kind: 'supply',
			dimension: 'count',
			displayUnit: 'each'
		})).id;
		await recordOpening(db, {
			itemId: napkins,
			qtyBase: 100,
			unitCostCents: 2,
			occurredAt: Date.now() - 86_400_000,
			userId: null
		});
	});
	const act = (name: keyof typeof pageActions, values: Record<string, string>, id: string) => {
		const fd = new FormData();
		for (const [k, v] of Object.entries(values)) fd.set(k, v);
		return (pageActions[name] as unknown as Fn)({
			request: new Request('http://localhost/events', { method: 'POST', body: fd }),
			params: { id },
			locals: {}
		});
	};
	const line = { itemId: '', containers: '2', qtyEach: '10', unit: 'each' };

	it('addSupply saves a line', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 5) });
		const r = await act('addSupply', { ...line, itemId: napkins }, ev.id);
		expect(r).toMatchObject({ action: 'addSupply', ok: true });
		expect(await listSupplies(db, ev.id)).toMatchObject([{ amountText: '2 × 10 each', taken: false }]);
	});

	it('addSupply with errors keeps the values', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 5) });
		const r = await act('addSupply', { ...line, itemId: napkins, qtyEach: '' }, ev.id);
		expect(r.status).toBe(400);
		expect(r.data).toMatchObject({
			action: 'addSupply',
			fields: { qty: 'Must be greater than 0' },
			values: { containers: '2', itemId: napkins }
		});
	});

	it('takeSupplies marks the list taken', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 5) });
		await act('addSupply', { ...line, itemId: napkins }, ev.id);
		await act('takeSupplies', {}, ev.id);
		expect((await listSupplies(db, ev.id))[0].taken).toBe(true);
		expect((await getItem(db, napkins))!.onHandBase).toBe(80);
	});

	it('cameBack saves per container', async () => {
		const ev = await createEvent(db, { name: 'Fair', date: today });
		await act('addSupply', { ...line, itemId: napkins }, ev.id);
		const id = (await listSupplies(db, ev.id))[0].id;
		await act('cameBack', { supplyId: id, q0: '4', q1: '1' }, ev.id);
		expect((await listSupplies(db, ev.id))[0].cameBack).toEqual([4, 1]);
		expect((await getItem(db, napkins))!.onHandBase).toBe(92.5);
	});

	it("a supply of another event can't be changed here", async () => {
		const ev = await createEvent(db, { name: 'Fair', date: addDays(today, 5) });
		const other = await createEvent(db, { name: 'Other', date: addDays(today, 5) });
		await act('addSupply', { ...line, itemId: napkins }, other.id);
		const id = (await listSupplies(db, other.id))[0].id;
		const r = await act('removeSupply', { supplyId: id }, ev.id);
		expect(r.status).toBe(400);
		expect(await listSupplies(db, other.id)).toHaveLength(1);
	});

	it("the page takes supplies on the event's day", async () => {
		const ev = await createEvent(db, { name: 'Fair', date: today });
		await addSupply(
			db,
			ev.id,
			{ itemId: napkins, containers: 1, qtyEach: 10, unit: 'each' },
			{ today: addDays(today, -1), userId: null, now: Date.now() }
		);
		expect((await listSupplies(db, ev.id))[0].taken).toBe(false);
		const d = (pageLoad as unknown as Fn)({
			params: { id: ev.id },
			url: new URL(`http://localhost/events/${ev.id}?tab=plan`)
		}) as unknown as { supplies: { taken: boolean }[]; supplyChoices: unknown[] };
		expect(d.supplies[0].taken).toBe(true);
		expect(d.supplyChoices).toHaveLength(1);
	});
});
