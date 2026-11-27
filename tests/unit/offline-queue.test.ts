import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { memoryStore, type QueueEntry, type QueueStore } from '../../src/lib/offline/queue';
import { idbStore } from '../../src/lib/offline/idb-store';

const entry = (id: string, createdAt: number, message: string | null = null): QueueEntry => ({
	id,
	op: { kind: 'undo', id, saleId: 's' },
	createdAt,
	state: 'pending',
	message,
	attempts: 0
});

const suites: [string, () => QueueStore][] = [
	['memoryStore', () => memoryStore()],
	['idbStore', () => idbStore()]
];

for (const [name, make] of suites) {
	describe(name, () => {
		it('orders by createdAt then id', async () => {
			const s = make();
			await s.put(entry('b', 2));
			await s.put(entry('z', 1));
			await s.put(entry('a', 2));
			expect((await s.all()).map((e) => e.id)).toEqual(['z', 'a', 'b']);
		});
		it('deletes', async () => {
			const s = make();
			await s.put(entry('d1', 1));
			await s.delete('d1');
			expect((await s.all()).find((e) => e.id === 'd1')).toBeUndefined();
		});
		it('a put with the same id replaces', async () => {
			const s = make();
			await s.put(entry('r1', 1));
			await s.put(entry('r1', 1, 'changed'));
			const all = (await s.all()).filter((e) => e.id === 'r1');
			expect(all).toHaveLength(1);
			expect(all[0].message).toBe('changed');
		});
	});
}
