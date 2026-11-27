import { afterEach, beforeEach } from 'vitest';
import { currentEvent, sellEvent, storedPick } from '../../src/routes/sell/event.svelte';
import { todayYmd } from '../../src/lib/dates';
import type { QueueEntry } from '../../src/lib/offline/queue';

const tax = { mode: 'off', rateBps: 0 } as const;
const a = { id: 'a', name: 'Morning market', tax };
const b = { id: 'b', name: 'Evening fair', tax };
const NOW = new Date('2026-11-27T15:00:00Z');
const today = todayYmd('UTC', NOW);

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	sellEvent.pick = null;
	sellEvent.ready = true;
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('currentEvent', () => {
	it('cached data from another day gives no events and no question', () => {
		sellEvent.pick = { day: '2026-11-26', id: 'a' };
		const r = currentEvent(
			{ events: [a, b], today: '2026-11-26', timezone: 'UTC', defaultTax: tax },
			[]
		);
		expect(r).toEqual({ events: [], event: null, needsChoice: false, stale: true });
	});

	it("today's data uses the device pick", () => {
		sellEvent.pick = { day: today, id: 'b' };
		const r = currentEvent({ events: [a, b], today, timezone: 'UTC', defaultTax: tax }, []);
		expect(r).toMatchObject({ event: b, needsChoice: false, stale: false });
	});

	it('asks only once the saved pick has been read', () => {
		sellEvent.ready = false;
		expect(
			currentEvent({ events: [a, b], today, timezone: 'UTC', defaultTax: tax }, []).needsChoice
		).toBe(false);
		sellEvent.ready = true;
		expect(
			currentEvent({ events: [a, b], today, timezone: 'UTC', defaultTax: tax }, []).needsChoice
		).toBe(true);
	});
});

describe('currentEvent with events started on this device', () => {
	const entry = (date: string): QueueEntry => ({
		id: 'p',
		op: { kind: 'event', id: 'p', name: 'Pop-up', date, createdAt: 1 },
		createdAt: 1,
		state: 'pending',
		message: null,
		attempts: 0
	});
	const pop = { id: 'p', name: 'Pop-up', tax };
	const d = (events: (typeof a)[]) => ({ events, today, timezone: 'UTC', defaultTax: tax });

	it('a pending event dated today is one of the events, and a pick of it selects it', () => {
		sellEvent.pick = { day: today, id: 'p' };
		const r = currentEvent(d([a]), [entry(today)]);
		expect(r.events).toEqual([a, pop]);
		expect(r.event).toEqual(pop);
	});
	it('once the same id is loaded it appears once, and the pick still holds', () => {
		sellEvent.pick = { day: today, id: 'p' };
		const r = currentEvent(d([a, pop]), [entry(today)]);
		expect(r.events).toEqual([a, pop]);
		expect(r.event).toEqual(pop);
	});
	it('an event op dated another day does not appear', () => {
		expect(currentEvent(d([]), [entry('2026-11-26')]).events).toEqual([]);
	});
});

describe('storedPick', () => {
	const store = (impl: object) => vi.stubGlobal('localStorage', impl);

	it('reads a saved pick', () => {
		store({ getItem: () => JSON.stringify({ day: today, id: 'a' }) });
		expect(storedPick()).toEqual({ day: today, id: 'a' });
	});
	it('malformed JSON or the wrong shape is no pick', () => {
		store({ getItem: () => '{nope' });
		expect(storedPick()).toBeNull();
		store({ getItem: () => JSON.stringify({ day: 5, id: 'a' }) });
		expect(storedPick()).toBeNull();
		store({ getItem: () => null });
		expect(storedPick()).toBeNull();
	});
	it('a throwing localStorage is no pick', () => {
		store({
			getItem: () => {
				throw new Error('blocked');
			}
		});
		expect(storedPick()).toBeNull();
	});
	it('no localStorage at all (server) is no pick', () => {
		vi.stubGlobal('localStorage', undefined);
		expect(storedPick()).toBeNull();
	});
});
