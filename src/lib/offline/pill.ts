import type { SyncOp } from '../sync-ops';
import type { QueueEntry } from './queue';

const MIN = 60_000;
const HOUR = 60 * MIN;

export type PillTone = 'plain' | 'warn' | 'danger';

/** The Selling bar's connection pill: what it says and how loudly. */
export function pillOf(s: {
	connection: 'unknown' | 'online' | 'offline' | 'signed-out';
	waiting: number;
	oldestAt: number | null;
	now: number;
}): { text: string; tone: PillTone } {
	if (s.connection === 'signed-out')
		return { text: s.waiting ? `Signed out · ${s.waiting} waiting` : 'Signed out', tone: 'danger' };
	const word = s.connection === 'offline' ? 'Offline' : 'Online';
	if (!s.waiting) return { text: word, tone: 'plain' };
	const age = s.oldestAt === null ? 0 : s.now - s.oldestAt;
	if (age >= HOUR)
		return { text: `${s.waiting} not synced · ${Math.floor(age / HOUR)} h`, tone: 'danger' };
	return { text: `${word} · ${s.waiting} waiting`, tone: age >= 10 * MIN ? 'warn' : 'plain' };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 sales and 1 giveaway waiting", over pending and rejected entries. */
export function waitingText(entries: QueueEntry[]): string {
	if (!entries.length) return 'Nothing waiting';
	const sales = entries.filter((e) => e.op.kind === 'sale').length;
	const gifts = entries.filter((e) => e.op.kind === 'giveaway').length;
	const parts = [
		sales ? plural(sales, 'sale', 'sales') : null,
		gifts ? plural(gifts, 'giveaway', 'giveaways') : null
	].filter((p) => p !== null);
	if (!parts.length) return `${plural(entries.length, 'change', 'changes')} waiting`;
	return `${parts.join(' and ')} waiting`;
}

/** "less than a minute ago", "12 min ago", "1 h ago". */
export function agoText(at: number, now: number): string {
	const age = Math.max(0, now - at);
	if (age < MIN) return 'less than a minute ago';
	if (age < HOUR) return `${Math.floor(age / MIN)} min ago`;
	return `${Math.floor(age / HOUR)} h ago`;
}

/** A short line naming what a queued op was, built on the device. */
export function entrySummary(op: SyncOp, names: Map<string, string>): string {
	const name = (id: string) => names.get(id) ?? 'item';
	switch (op.kind) {
		case 'sale':
			return `Sale: ${op.lines
				.map((l) => (l.kind === 'product' ? `${l.qty} ${name(l.productId)}` : l.description))
				.join(', ')}`;
		case 'giveaway':
			return `Giveaway: ${op.lines.map((l) => `${l.qty} ${name(l.productId)}`).join(', ')}`;
		case 'undo':
			return 'Undo of a sale';
		case 'undoGiveaway':
			return 'Undo of a giveaway';
		case 'event':
			return `New event: ${op.name}`;
		case 'till':
			return op.field === 'start' ? 'Till: starting cash' : 'Till: count';
	}
}
