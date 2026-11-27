import type { SyncOp } from '../sync-ops';

export type QueueEntry = {
	id: string;
	op: SyncOp;
	createdAt: number;
	state: 'pending' | 'rejected';
	message: string | null;
	attempts: number;
};

export interface QueueStore {
	all(): Promise<QueueEntry[]>;
	put(e: QueueEntry): Promise<void>;
	delete(id: string): Promise<void>;
}

export function sortEntries(entries: QueueEntry[]): QueueEntry[] {
	return entries.sort(
		(a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

export function memoryStore(): QueueStore {
	const map = new Map<string, QueueEntry>();
	return {
		async all() {
			return sortEntries([...map.values()].map((e) => structuredClone(e)));
		},
		async put(e) {
			map.set(e.id, structuredClone(e));
		},
		async delete(id) {
			map.delete(id);
		}
	};
}
