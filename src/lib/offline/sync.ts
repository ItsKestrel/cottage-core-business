import { type SyncOp, type SyncResult } from '../sync-ops';
import type { QueueEntry, QueueStore } from './queue';

/** What a sync did. Every outcome carries the counts of earlier batches that did land. */
export type SyncCounts = { synced: number; rejected: number; posted: number };
export type SyncOutcome = SyncCounts &
	({ kind: 'ok' } | { kind: 'offline' } | { kind: 'signed-out' } | { kind: 'server-error' });

const BATCH = 50;

export function defaultPost(ops: SyncOp[]): Promise<Response> {
	return fetch('/sell/sync', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ops }),
		redirect: 'manual'
	});
}

/**
 * Posts every pending entry in batches and applies the per-op results.
 * `inFlight` (optional) holds the ids of the batch currently on the wire, so a caller
 * can refuse to drop them.
 */
export async function syncOnce(
	store: QueueStore,
	post: (ops: SyncOp[]) => Promise<Response> = defaultPost,
	inFlight: Set<string> = new Set()
): Promise<SyncOutcome> {
	const pending = (await store.all()).filter((e) => e.state === 'pending');
	const counts: SyncCounts = { synced: 0, rejected: 0, posted: 0 };
	for (let i = 0; i < pending.length; i += BATCH) {
		const batch = pending.slice(i, i + BATCH);
		for (const e of batch) inFlight.add(e.id);
		try {
			const failure = await sendBatch(store, batch, post, counts);
			if (failure) return { kind: failure, ...counts };
		} finally {
			for (const e of batch) inFlight.delete(e.id);
		}
	}
	return { kind: 'ok', ...counts };
}

async function sendBatch(
	store: QueueStore,
	batch: QueueEntry[],
	post: (ops: SyncOp[]) => Promise<Response>,
	counts: SyncCounts
): Promise<'offline' | 'signed-out' | 'server-error' | null> {
	let res: Response;
	try {
		res = await post(batch.map((e) => e.op));
	} catch {
		return 'offline';
	}
	if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403)
		return 'signed-out';
	if (res.status >= 500) return 'server-error';
	let results: SyncResult[];
	try {
		const body = (await res.json()) as { results?: SyncResult[] };
		if (!res.ok || !Array.isArray(body.results)) return 'server-error';
		results = body.results;
	} catch {
		return 'server-error';
	}
	counts.posted += batch.length;
	const byId = new Map(results.map((r) => [r.id, r]));
	// An entry dropped while the post was in flight must not be written back.
	const live = new Set((await store.all()).map((e) => e.id));
	for (const e of batch) {
		const r = byId.get(e.id);
		if (!r) continue;
		if (r.status === 'ok') {
			await store.delete(e.id);
			counts.synced++;
		} else if (!live.has(e.id)) {
			continue;
		} else if (r.status === 'rejected') {
			await store.put({ ...e, state: 'rejected', message: r.message ?? null });
			counts.rejected++;
		} else {
			await store.put({ ...e, attempts: e.attempts + 1 });
		}
	}
	return null;
}
