import { describe, expect, it } from 'vitest';
import { agoText, entrySummary, pillOf, waitingText } from '../../src/lib/offline/pill';
import type { QueueEntry } from '../../src/lib/offline/queue';
import type { SyncOp } from '../../src/lib/sync-ops';

const MIN = 60_000;
const now = 1_000_000_000;

describe('pillOf', () => {
	it('nothing waiting: Online or Offline, plain; unknown shows as Online', () => {
		const base = { waiting: 0, oldestAt: null, now };
		expect(pillOf({ ...base, connection: 'online' })).toEqual({ text: 'Online', tone: 'plain' });
		expect(pillOf({ ...base, connection: 'offline' })).toEqual({ text: 'Offline', tone: 'plain' });
		expect(pillOf({ ...base, connection: 'unknown' })).toEqual({ text: 'Online', tone: 'plain' });
	});

	it('signed out with nothing waiting: Signed out, danger', () => {
		expect(pillOf({ connection: 'signed-out', waiting: 0, oldestAt: null, now })).toEqual({
			text: 'Signed out',
			tone: 'danger'
		});
	});

	it('some waiting, oldest under 10 min: plain', () => {
		const s = { waiting: 3, oldestAt: now - 9 * MIN - 59_000, now };
		expect(pillOf({ ...s, connection: 'online' })).toEqual({
			text: 'Online · 3 waiting',
			tone: 'plain'
		});
		expect(pillOf({ ...s, connection: 'offline' })).toEqual({
			text: 'Offline · 3 waiting',
			tone: 'plain'
		});
	});

	it('oldest from 10 min: the same text, warn', () => {
		const s = { waiting: 3, oldestAt: now - 10 * MIN, now };
		expect(pillOf({ ...s, connection: 'offline' })).toEqual({
			text: 'Offline · 3 waiting',
			tone: 'warn'
		});
		expect(pillOf({ ...s, connection: 'unknown', oldestAt: now - 59 * MIN })).toEqual({
			text: 'Online · 3 waiting',
			tone: 'warn'
		});
	});

	it('oldest from 60 min: n not synced · h, danger, whole hours floored', () => {
		expect(pillOf({ connection: 'offline', waiting: 3, oldestAt: now - 60 * MIN, now })).toEqual({
			text: '3 not synced · 1 h',
			tone: 'danger'
		});
		expect(pillOf({ connection: 'online', waiting: 3, oldestAt: now - 179 * MIN, now })).toEqual({
			text: '3 not synced · 2 h',
			tone: 'danger'
		});
	});

	it('signed out with some waiting: Signed out · n waiting, danger', () => {
		expect(pillOf({ connection: 'signed-out', waiting: 3, oldestAt: now - MIN, now })).toEqual({
			text: 'Signed out · 3 waiting',
			tone: 'danger'
		});
		expect(
			pillOf({ connection: 'signed-out', waiting: 3, oldestAt: now - 120 * MIN, now })
		).toEqual({ text: 'Signed out · 3 waiting', tone: 'danger' });
	});
});

const entry = (op: SyncOp, state: QueueEntry['state'] = 'pending'): QueueEntry => ({
	id: op.id,
	op,
	createdAt: 1,
	state,
	message: null,
	attempts: 0
});
const sale = (id: string): SyncOp => ({
	kind: 'sale',
	id,
	occurredAt: 1,
	eventId: null,
	paymentTypeId: 'cash',
	cashReceivedCents: null,
	saleDiscount: null,
	tax: { mode: 'off', rateBps: 0 },
	lines: [
		{
			kind: 'product',
			productId: 'c',
			qty: 2,
			listPriceCents: 100,
			taxable: false,
			discount: null
		},
		{
			kind: 'product',
			productId: 'b',
			qty: 1,
			listPriceCents: 100,
			taxable: false,
			discount: null
		},
		{ kind: 'other', description: 'Tip jar', amountCents: 50, taxable: false, discount: null }
	]
});
const giveaway = (id: string): SyncOp => ({
	kind: 'giveaway',
	id,
	occurredAt: 1,
	eventId: null,
	lines: [{ productId: 'c', qty: 1 }]
});
const undo = (id: string): SyncOp => ({ kind: 'undo', id, saleId: 's' });

describe('waitingText', () => {
	it('Nothing waiting when empty', () => {
		expect(waitingText([])).toBe('Nothing waiting');
	});
	it('counts sales and giveaways, pending and rejected, with singulars', () => {
		expect(
			waitingText([
				entry(sale('a')),
				entry(sale('b'), 'rejected'),
				entry(sale('c')),
				entry(giveaway('g')),
				entry(undo('u'))
			])
		).toBe('3 sales and 1 giveaway waiting');
		expect(waitingText([entry(sale('a'))])).toBe('1 sale waiting');
		expect(waitingText([entry(giveaway('a')), entry(giveaway('b'))])).toBe('2 giveaways waiting');
	});
	it('a new event is not a sale', () => {
		const ev: SyncOp = { kind: 'event', id: 'e', name: 'Pop-up', date: '2026-11-27', createdAt: 1 };
		expect(waitingText([entry(ev), entry(sale('a'))])).toBe('1 sale waiting');
	});
	it('only undos: changes', () => {
		expect(waitingText([entry(undo('u'))])).toBe('1 change waiting');
		expect(waitingText([entry(undo('u')), entry(undo('v'))])).toBe('2 changes waiting');
	});
});

describe('agoText', () => {
	it('less than a minute, floored minutes, hours from 60 min', () => {
		expect(agoText(now - 59_000, now)).toBe('less than a minute ago');
		expect(agoText(now - 12 * MIN - 59_000, now)).toBe('12 min ago');
		expect(agoText(now - 60 * MIN, now)).toBe('1 h ago');
		expect(agoText(now - 150 * MIN, now)).toBe('2 h ago');
	});
});

describe('entrySummary', () => {
	const names = new Map([
		['c', 'Cookie'],
		['b', 'Brownie']
	]);
	it('summarises each op kind', () => {
		expect(entrySummary(sale('a'), names)).toBe('Sale: 2 Cookie, 1 Brownie, Tip jar');
		expect(entrySummary(giveaway('g'), names)).toBe('Giveaway: 1 Cookie');
		expect(entrySummary(undo('u'), names)).toBe('Undo of a sale');
		expect(entrySummary({ kind: 'undoGiveaway', id: 'x', giveawayId: 'g' }, names)).toBe(
			'Undo of a giveaway'
		);
	});
	it('a new event names it', () => {
		expect(
			entrySummary(
				{ kind: 'event', id: 'e', name: 'Farmers market', date: '2026-11-27', createdAt: 1 },
				names
			)
		).toBe('New event: Farmers market');
	});
	it('a till entry says which amount', () => {
		const till = (field: 'start' | 'counted') =>
			({
				kind: 'till',
				id: 't',
				eventId: null,
				day: '2026-12-07',
				field,
				cents: 100,
				at: 1
			}) as const;
		expect(entrySummary(till('start'), names)).toBe('Till: starting cash');
		expect(entrySummary(till('counted'), names)).toBe('Till: count');
	});
	it('an unknown product shows as item', () => {
		expect(entrySummary(giveaway('g'), new Map())).toBe('Giveaway: 1 item');
	});
});
