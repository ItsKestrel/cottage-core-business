import { todayYmd } from '../dates';
import type { QueueEntry } from './queue';

/** Product quantity taken by pending sales and giveaways, minus those a pending undo cancels. */
export function pendingTaken(entries: QueueEntry[]): Map<string, number> {
	const pending = entries.filter((e) => e.state === 'pending').map((e) => e.op);
	const cancelled = new Set<string>();
	for (const op of pending) {
		if (op.kind === 'undo') cancelled.add(op.saleId);
		if (op.kind === 'undoGiveaway') cancelled.add(op.giveawayId);
	}
	const taken = new Map<string, number>();
	const add = (productId: string, qty: number) =>
		taken.set(productId, (taken.get(productId) ?? 0) + qty);
	for (const op of pending) {
		if (cancelled.has(op.id)) continue;
		if (op.kind === 'sale') {
			for (const l of op.lines) if (l.kind === 'product') add(l.productId, l.qty);
		} else if (op.kind === 'giveaway') {
			for (const l of op.lines) add(l.productId, l.qty);
		}
	}
	return taken;
}

/** Pending sales on a business date, less pending undos. Never below 0. */
export function pendingSalesOn(entries: QueueEntry[], timeZone: string, ymd: string): number {
	let n = 0;
	for (const e of entries) {
		if (e.state !== 'pending') continue;
		const op = e.op;
		if (op.kind === 'sale' && todayYmd(timeZone, new Date(op.occurredAt)) === ymd) n++;
		else if (op.kind === 'undo') n--;
	}
	return Math.max(0, n);
}

/** End of day's rows less what the device's pending sales and giveaways take. Never below 0. */
export function freshAfterPending<R extends { id: string; fresh: number }>(
	rows: R[],
	entries: QueueEntry[]
): R[] {
	const taken = pendingTaken(entries);
	return rows.map((r) => ({ ...r, fresh: Math.max(0, r.fresh - (taken.get(r.id) ?? 0)) }));
}

/** "2 sales still waiting to sync", over pending sales a pending undo hasn't cancelled. */
export function waitingSalesText(entries: QueueEntry[]): string | null {
	const pending = entries.filter((e) => e.state === 'pending').map((e) => e.op);
	const undone = new Set(pending.flatMap((op) => (op.kind === 'undo' ? [op.saleId] : [])));
	const n = pending.filter((op) => op.kind === 'sale' && !undone.has(op.id)).length;
	if (n === 0) return null;
	return `${n} ${n === 1 ? 'sale' : 'sales'} still waiting to sync`;
}
