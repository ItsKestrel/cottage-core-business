// The browser's edits keep the version before, through the endpoint every page posts to.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';
import { editHistory, syncDevices } from '../../src/lib/core/db/schema';
import { closeDb, getDb } from '../../src/lib/server/db';
import { serverFiles } from '../../src/lib/server/files';
import { tick } from '../../src/lib/server/backup/schedule';
import { KEEP_MS, lastEdit } from '../../src/lib/sync/history';
import { POST } from '../../src/routes/api/action/+server';
import { seedBusiness, type Business } from './helpers/business';
import { QUINN } from './helpers/event';

let dir: string;
let b: Business;
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'edits-'));
	vi.stubEnv('DATA_DIR', dir);
	const db = getDb();
	b = await seedBusiness(db, serverFiles());
	db.insert(syncDevices).values({ id: 'd', userId: 'quinn', label: 'D', createdAt: 1 }).run();
});
afterEach(() => {
	closeDb();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

const post = async (url: string, fields: Record<string, string>) => {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	const at = new URL(`/api/action?url=${encodeURIComponent(url)}`, 'http://localhost');
	const r = await POST({
		url: at,
		request: new Request(at, { method: 'POST', body }),
		locals: { user: { ...QUINN, id: 'sam' }, session: null },
		cookies: { get: () => undefined, set() {}, delete() {} }
	} as unknown as RequestEvent as never);
	return await r.json();
};

it('an edit in the browser keeps the version before, who and when', async () => {
	const r = await post('/settings/payment-types?/renamePayment', { id: 'pay-card', label: 'Tap' });
	expect(r.type).toBe('success');
	const last = await lastEdit(getDb(), { kind: 'payment-type', id: 'pay-card' });
	expect(last).toMatchObject({
		byName: 'Sam',
		before: {
			fields: [
				['id', 'pay-card'],
				['label', 'Card']
			]
		}
	});
	expect(Math.abs(last!.at - Date.now())).toBeLessThan(5000);
});

it('a sale, a payment or a refused edit keeps nothing', async () => {
	await post(`/orders/${b.order}?/pay`, {
		kind: 'payment',
		amount: '1',
		paymentTypeId: 'pay-cash'
	});
	expect(
		(await post('/settings/payment-types?/renamePayment', { id: 'pay-card', label: '' })).type
	).toBe('failure');
	expect(getDb().select().from(editHistory).all()).toEqual([]);
});

it('old history goes with the daily tidying', async () => {
	await post('/settings/payment-types?/renamePayment', { id: 'pay-card', label: 'Tap' });
	await tick(Date.now() + KEEP_MS / 2);
	expect(getDb().select().from(editHistory).all()).toHaveLength(1);
	await tick(Date.now() + KEEP_MS + 5000);
	expect(getDb().select().from(editHistory).all()).toEqual([]);
});
