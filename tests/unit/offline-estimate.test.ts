import { describe, it, expect } from 'vitest';
import type { QueueEntry } from '../../src/lib/offline/queue';
import { pendingTaken, pendingSalesOn } from '../../src/lib/offline/estimate';
import type { SyncOp } from '../../src/lib/sync-ops';

const q = (op: SyncOp, state: QueueEntry['state'] = 'pending'): QueueEntry => ({
	id: op.id,
	op,
	createdAt: 1,
	state,
	message: null,
	attempts: 0
});
const sale = (id: string, occurredAt: number, productId = 'p1', qty = 2): SyncOp => ({
	kind: 'sale',
	id,
	occurredAt,
	eventId: null,
	paymentTypeId: 'cash',
	cashReceivedCents: null,
	saleDiscount: null,
	tax: { mode: 'off', rateBps: 0 },
	lines: [
		{ kind: 'product', productId, qty, listPriceCents: 100, taxable: false, discount: null },
		{ kind: 'other', description: 'x', amountCents: 50, taxable: false, discount: null }
	]
});
const giveaway = (id: string): SyncOp => ({
	kind: 'giveaway',
	id,
	occurredAt: 1,
	eventId: null,
	lines: [{ productId: 'p1', qty: 1 }]
});

describe('pendingTaken', () => {
	it('a pending sale and giveaway are counted per product', () => {
		const m = pendingTaken([q(sale('s1', 1)), q(giveaway('g1')), q(sale('s2', 1, 'p2', 3))]);
		expect(m.get('p1')).toBe(3);
		expect(m.get('p2')).toBe(3);
	});
	it('a pending undo cancels its sale', () => {
		const m = pendingTaken([
			q(sale('s1', 1)),
			q({ kind: 'undo', id: 'u1', saleId: 's1' }),
			q(giveaway('g1')),
			q({ kind: 'undoGiveaway', id: 'u2', giveawayId: 'g1' })
		]);
		expect(m.get('p1') ?? 0).toBe(0);
	});
	it('rejected ops are not counted', () => {
		expect(pendingTaken([q(sale('s1', 1), 'rejected')]).get('p1') ?? 0).toBe(0);
	});
});

describe('pendingSalesOn', () => {
	it('counts only that business date', () => {
		const day1 = Date.UTC(2026, 5, 10, 18);
		const day2 = Date.UTC(2026, 5, 11, 18);
		const entries = [q(sale('a', day1)), q(sale('b', day1)), q(sale('c', day2))];
		expect(pendingSalesOn(entries, 'UTC', '2026-06-10')).toBe(2);
		expect(pendingSalesOn(entries, 'UTC', '2026-06-11')).toBe(1);
	});
	it('subtracts undos but never goes below 0', () => {
		const t = Date.UTC(2026, 5, 10, 18);
		const e = [
			q(sale('a', t)),
			q({ kind: 'undo', id: 'u1', saleId: 'a' }),
			q({ kind: 'undo', id: 'u2', saleId: 'zz' })
		];
		expect(pendingSalesOn(e, 'UTC', '2026-06-10')).toBe(0);
	});
});
