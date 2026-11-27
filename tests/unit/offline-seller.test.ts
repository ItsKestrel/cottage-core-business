import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryStore, type QueueEntry, type QueueStore } from '../../src/lib/offline/queue';
import type { SyncOp } from '../../src/lib/sync-ops';

vi.stubGlobal('window', {});
vi.stubGlobal('indexedDB', {});

const undo = (id: string): SyncOp => ({ kind: 'undo', id, saleId: 's' });

async function load() {
	vi.resetModules();
	const m = await import('../../src/lib/offline/seller.svelte');
	const store: QueueStore = memoryStore();
	m._useStore(store);
	return { m, store };
}

const pendingEntry = (id: string, createdAt = 1): QueueEntry => ({
	id,
	op: undo(id),
	createdAt,
	state: 'pending',
	message: null,
	attempts: 0
});

/** A fetch stub that records every posted op id and holds each post until released. */
function heldFetch() {
	const posted: string[] = [];
	const waiting: (() => void)[] = [];
	const fetch = async (_url: string, init: { body: string }) => {
		const { ops } = JSON.parse(init.body) as { ops: SyncOp[] };
		posted.push(...ops.map((o) => o.id));
		await new Promise<void>((res) => waiting.push(res));
		return new Response(JSON.stringify({ results: ops.map((o) => ({ id: o.id, status: 'ok' })) }));
	};
	const releaseAll = () => {
		for (const r of waiting.splice(0)) r();
	};
	return { posted, waiting, fetch, releaseAll };
}

beforeEach(() => vi.unstubAllGlobals());

describe('seller', () => {
	it('dropPending refuses an entry that is on the wire, and drops one that is not', async () => {
		vi.stubGlobal('window', {});
		vi.stubGlobal('indexedDB', {});
		const { m, store } = await load();
		let release!: (r: Response) => void;
		vi.stubGlobal('fetch', () => new Promise<Response>((res) => (release = res)));
		await m.enqueue(undo('a'));
		await vi.waitFor(() => expect(m.seller.syncing).toBe(true));
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		expect(await m.dropPending('a')).toBe(false);
		expect((await store.all()).map((e) => e.id)).toEqual(['a']);
		release(new Response(JSON.stringify({ results: [{ id: 'a', status: 'ok' }] })));
		await vi.waitFor(() => expect(m.seller.syncing).toBe(false));
		expect(await store.all()).toEqual([]);
		// not in flight any more: a fresh pending entry can be dropped
		await store.put({
			id: 'b',
			op: undo('b'),
			createdAt: 1,
			state: 'pending',
			message: null,
			attempts: 0
		});
		expect(await m.dropPending('b')).toBe(true);
	});

	it('a sync of an empty queue leaves the connection state alone', async () => {
		vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
		vi.stubGlobal('document', {
			addEventListener() {},
			removeEventListener() {},
			visibilityState: 'visible'
		});
		vi.stubGlobal('indexedDB', {});
		const { m } = await load();
		vi.stubGlobal('fetch', async () => {
			throw new Error('must not post');
		});
		m.seller.connection = 'signed-out';
		const stop = m.startSync();
		await vi.waitFor(() => expect(m.seller.syncing).toBe(false));
		await new Promise((r) => setTimeout(r, 20));
		expect(m.seller.connection).toBe('signed-out');
		stop();
	});

	it('an Undo of a sale in batch 3 while batch 1 is on the wire: never posted, never back', async () => {
		vi.stubGlobal('window', {});
		vi.stubGlobal('indexedDB', {});
		const { m, store } = await load();
		for (let i = 0; i < 119; i++) await store.put(pendingEntry(`e${i}`, i));
		const f = heldFetch();
		vi.stubGlobal('fetch', f.fetch);
		await m.enqueue(undo('e119'));
		await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
		expect(await m.dropPending('e110')).toBe(true);
		// Keep releasing until the sync is done.
		await vi.waitFor(() => {
			f.releaseAll();
			expect(m.seller.syncing).toBe(false);
		});
		expect(f.posted).toHaveLength(119);
		expect(f.posted).not.toContain('e110');
		expect(await store.all()).toEqual([]);
	});

	it('an Undo that reads the queue before a slower sync read resumes is never posted', async () => {
		vi.stubGlobal('window', {});
		vi.stubGlobal('indexedDB', {});
		const { m, store } = await load();
		// The second read (the sync's) is slow: it returns what the store held when it began.
		let calls = 0;
		let release!: () => void;
		const gate = new Promise<void>((res) => (release = res));
		const slow: QueueStore = {
			async all() {
				const snapshot = await store.all();
				if (++calls === 2) await gate;
				return snapshot;
			},
			put: (e) => store.put(e),
			delete: (id) => store.delete(id)
		};
		m._useStore(slow);
		const f = heldFetch();
		vi.stubGlobal('fetch', f.fetch);
		await m.enqueue(undo('a'));
		expect(calls).toBe(2);
		expect(await m.dropPending('a')).toBe(true);
		release();
		await vi.waitFor(() => {
			f.releaseAll();
			expect(m.seller.syncing).toBe(false);
		});
		expect(f.posted).toEqual([]);
		expect(await store.all()).toEqual([]);
	});

	it('discardEntry removes only a rejected entry', async () => {
		vi.stubGlobal('window', {});
		vi.stubGlobal('indexedDB', {});
		const { m, store } = await load();
		await store.put(pendingEntry('p'));
		await store.put({ ...pendingEntry('r', 2), state: 'rejected', message: 'why' });
		await m.discardEntry('p');
		await m.discardEntry('r');
		expect((await store.all()).map((e) => e.id)).toEqual(['p']);
	});
});
