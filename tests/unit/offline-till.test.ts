import type { QueueEntry } from '../../src/lib/offline/queue';
import {
	deviceTillKey,
	rememberTillStart,
	rememberedTills,
	shouldAskStart,
	tillStarted
} from '../../src/lib/offline/till';
import type { SyncOp } from '../../src/lib/sync-ops';

const DAY = '2026-12-07';
const entry = (op: SyncOp, state: QueueEntry['state'] = 'pending'): QueueEntry => ({
	id: op.id,
	op,
	createdAt: 1,
	state,
	message: null,
	attempts: 0
});
const till = (id: string, field: 'start' | 'counted', eventId: string | null = 'e1') =>
	entry({ kind: 'till', id, eventId, day: DAY, field, cents: 100, at: 1 });

const ask = (over: Partial<Parameters<typeof shouldAskStart>[0]> = {}) =>
	shouldAskStart({
		key: 'event:e1',
		hasEvent: true,
		started: false,
		skipped: new Set(),
		cartEmpty: true,
		choosing: false,
		stale: false,
		...over
	});

describe('the till on the device', () => {
	it("the device key matches the server's", () => {
		expect(deviceTillKey({ id: 'e1' }, DAY)).toBe('event:e1');
		expect(deviceTillKey(null, DAY)).toBe(`day:${DAY}`);
	});

	it('a queued start counts as started', () => {
		const loaded = [{ key: 'event:e1', started: false }];
		expect(tillStarted('event:e1', loaded, [], false)).toBe(false);
		expect(tillStarted('event:e1', loaded, [till('t1', 'start')], false)).toBe(true);
		expect(tillStarted('event:e1', loaded, [till('t1', 'counted')], false)).toBe(false);
		expect(tillStarted('event:e1', loaded, [till('t1', 'start', 'e2')], false)).toBe(false);
		expect(tillStarted('event:e1', loaded, [till('t1', 'start', null)], false)).toBe(false);
		expect(tillStarted(`day:${DAY}`, [], [till('t1', 'start', null)], false)).toBe(true);
		expect(
			tillStarted(
				'event:e1',
				loaded,
				[till('t1', 'start')].map((e) => ({ ...e, state: 'rejected' as const })),
				false
			)
		).toBe(false);
		expect(tillStarted('event:e1', [{ key: 'event:e1', started: true }], [], false)).toBe(true);
	});

	it('no prompt with stale data', () => {
		expect(ask({ stale: true })).toBe(false);
		expect(tillStarted('event:e1', [{ key: 'event:e1', started: true }], [], true)).toBe(false);
	});

	it('asks once per visit until started', () => {
		expect(ask()).toBe(true);
		expect(ask({ started: true })).toBe(false);
		expect(ask({ skipped: new Set(['event:e1']) })).toBe(false);
		expect(ask({ cartEmpty: false })).toBe(false);
		expect(ask({ choosing: true })).toBe(false);
		expect(ask({ hasEvent: false, key: `day:${DAY}` })).toBe(false);
	});

	it('a start saved here stays started after the data reloads from an older cache', () => {
		const store = new Map<string, string>();
		const storage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v)
		};
		rememberTillStart('event:e1', DAY, storage);
		// The op has synced and left the queue; the cached data still says not started.
		const loaded = [{ key: 'event:e1', started: false }];
		expect(tillStarted('event:e1', loaded, [], false, rememberedTills(DAY, storage))).toBe(true);
		expect(tillStarted('event:e2', loaded, [], false, rememberedTills(DAY, storage))).toBe(false);
		// Another day's memory is ignored, and the next one started drops it.
		expect(rememberedTills('2026-12-08', storage)).toEqual([]);
		rememberTillStart('day:2026-12-08', '2026-12-08', storage);
		expect(rememberedTills(DAY, storage)).toEqual([]);
		expect(rememberedTills('2026-12-08', storage)).toEqual(['day:2026-12-08']);
	});
});
