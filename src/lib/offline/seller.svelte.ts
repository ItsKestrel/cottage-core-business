const inBrowser = () => typeof window !== 'undefined' && typeof indexedDB !== 'undefined';

import { transport } from '../impl/transport';
import type { SyncOp } from '../sync-ops';
import { idbStore } from './idb-store';
import type { QueueEntry, QueueStore } from './queue';
import { defaultPost, syncOnce } from './sync';

export const seller: {
	connection: 'unknown' | 'online' | 'offline' | 'signed-out';
	entries: QueueEntry[];
	lastSyncedAt: number | null;
	syncing: boolean;
} = $state({ connection: 'unknown', entries: [], lastSyncedAt: null, syncing: false });

let store: QueueStore | null = null;
const getStore = () => (store ??= idbStore());

let rerun = false;
let persistAsked = false;
const inFlight = new Set<string>();
/**
 * Ids Undo is taking off the queue, filled before its first await: a sync never sends them,
 * even from a read it made before the drop. Op ids are unique, so they stay for the page's life.
 */
const dropped = new Set<string>();
let stopFn: (() => void) | null = null;
const listeners = new Set<() => void>();

async function refresh() {
	seller.entries = await getStore().all();
}

async function runSync(): Promise<void> {
	if (!inBrowser()) return;
	if (seller.syncing) {
		rerun = true;
		return;
	}
	seller.syncing = true;
	try {
		do {
			rerun = false;
			const out = await syncOnce(getStore(), defaultPost, inFlight, dropped);
			// With nothing posted there is no evidence about the connection: leave it alone.
			if (out.kind === 'server-error') seller.connection = 'online';
			else if (out.kind !== 'ok') seller.connection = out.kind;
			else if (out.posted > 0) seller.connection = 'online';
			if (out.kind === 'ok') seller.lastSyncedAt = Date.now();
			await refresh();
			if (out.synced >= 1) {
				seller.lastSyncedAt = Date.now();
				for (const fn of [...listeners]) fn();
			}
		} while (rerun);
	} finally {
		seller.syncing = false;
	}
	await refresh().catch(() => {});
}

export function startSync(): () => void {
	if (!inBrowser()) return () => {};
	if (stopFn) return stopFn;
	const hasPending = () => seller.entries.some((e) => e.state === 'pending');
	const onOnline = () => void runSync();
	const onVisible = () => {
		if (document.visibilityState === 'visible') void runSync();
	};
	window.addEventListener('online', onOnline);
	document.addEventListener('visibilitychange', onVisible);
	const timer = setInterval(() => {
		if (document.visibilityState === 'visible' && hasPending()) void runSync();
	}, 15_000);
	void refresh().then(runSync);
	stopFn = () => {
		window.removeEventListener('online', onOnline);
		document.removeEventListener('visibilitychange', onVisible);
		clearInterval(timer);
		stopFn = null;
	};
	return stopFn;
}

/** The sync sheet's Sync now: check the connection, then send what is waiting. */
export async function syncNow(): Promise<void> {
	await checkConnection();
	await runSync();
}

export async function enqueue(op: SyncOp): Promise<void> {
	await getStore().put({
		id: op.id,
		op,
		createdAt: Date.now(),
		state: 'pending',
		message: null,
		attempts: 0
	});
	await refresh();
	if (!persistAsked) {
		persistAsked = true;
		void navigator.storage?.persist?.();
	}
	void runSync();
}

export async function dropPending(id: string): Promise<boolean> {
	const already = dropped.has(id);
	dropped.add(id);
	let ok = false;
	try {
		const entry = (await getStore().all()).find((e) => e.id === id);
		// An entry on the wire may already be applied: the caller must queue a real undo.
		if (!entry || entry.state !== 'pending' || inFlight.has(id)) return false;
		await getStore().delete(id);
		ok = true;
	} finally {
		if (!ok && !already) dropped.delete(id);
	}
	await refresh();
	return true;
}

export async function retryEntry(id: string): Promise<void> {
	const entry = (await getStore().all()).find((e) => e.id === id);
	if (!entry) return;
	await getStore().put({ ...entry, state: 'pending', message: null });
	await refresh();
	void runSync();
}

/** Only a rejected entry: the selling screen counts a pending entry that vanishes as synced. */
export async function discardEntry(id: string): Promise<void> {
	const entry = (await getStore().all()).find((e) => e.id === id);
	if (entry?.state !== 'rejected') return;
	await getStore().delete(id);
	await refresh();
}

export async function checkConnection(): Promise<void> {
	if (!inBrowser()) return;
	try {
		await transport.request('/health', { cache: 'no-store' });
		if (seller.connection !== 'signed-out') seller.connection = 'online';
	} catch {
		seller.connection = 'offline';
	}
}

export function onSynced(fn: () => void): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/** Test hook: swap the device store. */
export function _useStore(s: QueueStore | null): void {
	store = s;
}
