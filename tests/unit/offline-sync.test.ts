import { describe, it, expect } from 'vitest';
import { memoryStore, type QueueEntry } from '../../src/lib/offline/queue';
import { syncOnce } from '../../src/lib/offline/sync';
import type { SyncOp, SyncResult } from '../../src/lib/sync-ops';

const entry = (id: string, createdAt = 1): QueueEntry => ({
	id,
	op: { kind: 'undo', id, saleId: 's' },
	createdAt,
	state: 'pending',
	message: null,
	attempts: 0
});

const json = (results: SyncResult[]) =>
	new Response(JSON.stringify({ results }), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
const withStatus = (status: SyncResult['status']) => async (ops: SyncOp[]) =>
	json(ops.map((o) => ({ id: o.id, status, message: status === 'ok' ? undefined : 'why' })));

async function seeded(...ids: string[]) {
	const store = memoryStore();
	for (const [i, id] of ids.entries()) await store.put(entry(id, i));
	return store;
}

describe('syncOnce', () => {
	it('ok results delete entries', async () => {
		const store = await seeded('a', 'b');
		const out = await syncOnce(store, withStatus('ok'));
		expect(out).toMatchObject({ kind: 'ok', synced: 2, rejected: 0 });
		expect(await store.all()).toEqual([]);
	});

	it('rejected entries are kept with their message and not sent again', async () => {
		const store = await seeded('a');
		const out = await syncOnce(store, withStatus('rejected'));
		expect(out).toMatchObject({ kind: 'ok', synced: 0, rejected: 1 });
		const [e] = await store.all();
		expect(e.state).toBe('rejected');
		expect(e.message).toBe('why');
		let sent = 0;
		await syncOnce(store, async (ops) => {
			sent += ops.length;
			return json([]);
		});
		expect(sent).toBe(0);
	});

	it('retry stays pending with attempts + 1', async () => {
		const store = await seeded('a');
		await syncOnce(store, withStatus('retry'));
		const [e] = await store.all();
		expect(e.state).toBe('pending');
		expect(e.attempts).toBe(1);
	});

	it('a network error is offline and keeps everything', async () => {
		const store = await seeded('a');
		const out = await syncOnce(store, async () => {
			throw new TypeError('Failed to fetch');
		});
		expect(out).toMatchObject({ kind: 'offline' });
		expect(await store.all()).toHaveLength(1);
	});

	it('a redirect is signed-out and keeps everything', async () => {
		const store = await seeded('a');
		const out = await syncOnce(
			store,
			async () => ({ type: 'opaqueredirect', status: 0 }) as Response
		);
		expect(out).toMatchObject({ kind: 'signed-out' });
		expect(await store.all()).toHaveLength(1);
	});

	it('a 401 is signed-out', async () => {
		const store = await seeded('a');
		expect(await syncOnce(store, async () => new Response(null, { status: 401 }))).toMatchObject({
			kind: 'signed-out'
		});
	});

	it('a 500 is server-error and keeps everything', async () => {
		const store = await seeded('a');
		const out = await syncOnce(store, async () => new Response(null, { status: 500 }));
		expect(out).toMatchObject({ kind: 'server-error' });
		expect(await store.all()).toHaveLength(1);
	});

	it('120 pending entries go in batches of 50, 50, 20', async () => {
		const store = await seeded(...Array.from({ length: 120 }, (_, i) => `e${i}`));
		const sizes: number[] = [];
		await syncOnce(store, async (ops) => {
			sizes.push(ops.length);
			return withStatus('ok')(ops);
		});
		expect(sizes).toEqual([50, 50, 20]);
		expect(await store.all()).toEqual([]);
	});

	it('an empty queue posts nothing', async () => {
		const out = await syncOnce(memoryStore(), async () => {
			throw new Error('should not post');
		});
		expect(out).toMatchObject({ kind: 'ok', synced: 0, posted: 0 });
	});

	it('earlier batches are reported when a later batch fails', async () => {
		const store = await seeded(...Array.from({ length: 60 }, (_, i) => `e${i}`));
		let n = 0;
		const out = await syncOnce(store, async (ops) => {
			if (n++ === 0) return withStatus('ok')(ops);
			throw new TypeError('Failed to fetch');
		});
		expect(out).toMatchObject({ kind: 'offline', synced: 50, posted: 50 });
		expect(await store.all()).toHaveLength(10);
	});

	it('an entry dropped while its post is in flight is not resurrected', async () => {
		const store = await seeded('a');
		const inFlight = new Set<string>();
		const out = await syncOnce(
			store,
			async (ops) => {
				expect(inFlight.has('a')).toBe(true);
				await store.delete('a');
				return withStatus('retry')(ops);
			},
			inFlight
		);
		expect(out).toMatchObject({ kind: 'ok', synced: 0 });
		expect(await store.all()).toEqual([]);
		expect(inFlight.size).toBe(0);
	});

	it('an entry deleted while an earlier batch is in flight is never posted', async () => {
		const store = await seeded(...Array.from({ length: 120 }, (_, i) => `e${i}`));
		const posted: string[] = [];
		await syncOnce(store, async (ops) => {
			// Undo of e110 (batch 3) while batch 1 is on the wire.
			if (posted.length === 0) await store.delete('e110');
			posted.push(...ops.map((o) => o.id));
			return withStatus('ok')(ops);
		});
		expect(posted).toHaveLength(119);
		expect(posted).not.toContain('e110');
		expect(await store.all()).toEqual([]);
	});

	it('an id being dropped is skipped even when the store still holds it', async () => {
		const store = await seeded('a', 'b');
		const posted: string[] = [];
		await syncOnce(
			store,
			async (ops) => {
				posted.push(...ops.map((o) => o.id));
				return withStatus('ok')(ops);
			},
			new Set(),
			new Set(['a'])
		);
		expect(posted).toEqual(['b']);
		expect((await store.all()).map((e) => e.id)).toEqual(['a']);
	});

	it('an entry added during a sync is sent in a later batch, and a retry is not resent', async () => {
		const store = await seeded('a');
		const posted: string[][] = [];
		await syncOnce(store, async (ops) => {
			posted.push(ops.map((o) => o.id));
			if (posted.length === 1) await store.put(entry('b', 5));
			return withStatus('retry')(ops);
		});
		expect(posted).toEqual([['a'], ['b']]);
	});
});
