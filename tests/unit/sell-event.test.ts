import { afterEach, beforeEach } from 'vitest';
import { currentEvent, sellEvent, storedPick } from '../../src/routes/sell/event.svelte';
import { todayYmd } from '../../src/lib/dates';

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
		const r = currentEvent({ events: [a, b], today: '2026-11-26', timezone: 'UTC' });
		expect(r).toEqual({ events: [], event: null, needsChoice: false, stale: true });
	});

	it("today's data uses the device pick", () => {
		sellEvent.pick = { day: today, id: 'b' };
		const r = currentEvent({ events: [a, b], today, timezone: 'UTC' });
		expect(r).toMatchObject({ event: b, needsChoice: false, stale: false });
	});

	it('asks only once the saved pick has been read', () => {
		sellEvent.ready = false;
		expect(currentEvent({ events: [a, b], today, timezone: 'UTC' }).needsChoice).toBe(false);
		sellEvent.ready = true;
		expect(currentEvent({ events: [a, b], today, timezone: 'UTC' }).needsChoice).toBe(true);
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
