import { type SyncOp, type SyncResult } from '../sync-ops';
import type { QueueStore } from './queue';

export type SyncOutcome =
	| { kind: 'ok'; synced: number; rejected: number }
	| { kind: 'offline' }
	| { kind: 'signed-out' }
	| { kind: 'server-error' };

const BATCH = 50;

export function defaultPost(ops: SyncOp[]): Promise<Response> {
	return fetch('/sell/sync', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ops }),
		redirect: 'manual'
	});
}

/** Posts every pending entry in batches and applies the per-op results. */
export async function syncOnce(
	store: QueueStore,
	post: (ops: SyncOp[]) => Promise<Response> = defaultPost
): Promise<SyncOutcome> {
	const pending = (await store.all()).filter((e) => e.state === 'pending');
	let synced = 0;
	let rejected = 0;
	for (let i = 0; i < pending.length; i += BATCH) {
		const batch = pending.slice(i, i + BATCH);
		let res: Response;
		try {
			res = await post(batch.map((e) => e.op));
		} catch {
			return { kind: 'offline' };
		}
		if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403)
			return { kind: 'signed-out' };
		if (res.status >= 500) return { kind: 'server-error' };
		let results: SyncResult[];
		try {
			const body = (await res.json()) as { results?: SyncResult[] };
			if (!res.ok || !Array.isArray(body.results)) return { kind: 'server-error' };
			results = body.results;
		} catch {
			return { kind: 'server-error' };
		}
		const byId = new Map(results.map((r) => [r.id, r]));
		for (const e of batch) {
			const r = byId.get(e.id);
			if (!r) continue;
			if (r.status === 'ok') {
				await store.delete(e.id);
				synced++;
			} else if (r.status === 'rejected') {
				await store.put({ ...e, state: 'rejected', message: r.message ?? null });
				rejected++;
			} else {
				await store.put({ ...e, attempts: e.attempts + 1 });
			}
		}
	}
	return { kind: 'ok', synced, rejected };
}
