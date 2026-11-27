import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryStore, type QueueStore } from '../../src/lib/offline/queue';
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
});
