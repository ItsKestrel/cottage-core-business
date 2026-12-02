import { pickEvent, type TodayEvent } from '../../src/lib/event-pick';
import { localEvents } from '../../src/lib/offline/local-events';
import type { QueueEntry } from '../../src/lib/offline/queue';
import type { SyncOp } from '../../src/lib/sync-ops';

const tax = { mode: 'off', rateBps: 0 } as const;
const a: TodayEvent = { id: 'a', name: 'Morning market', tax, menu: [] };
const b: TodayEvent = { id: 'b', name: 'Evening fair', tax, menu: [] };
const today = '2026-11-27';

describe('pickEvent', () => {
	it('one event today is chosen', () => {
		expect(pickEvent([a], null, today)).toEqual({ event: a, needsChoice: false });
	});
	it('two events and no pick needs a choice', () => {
		expect(pickEvent([a, b], null, today)).toEqual({ event: null, needsChoice: true });
	});
	it('a pick from yesterday is ignored', () => {
		expect(pickEvent([a, b], { day: '2026-11-26', id: 'a' }, today).needsChoice).toBe(true);
		expect(pickEvent([a], { day: '2026-11-26', id: 'none' }, today).event).toBe(a);
	});
	it('a stored pick for today picks that event', () => {
		expect(pickEvent([a, b], { day: today, id: 'b' }, today)).toEqual({
			event: b,
			needsChoice: false
		});
	});
	it('none means no event', () => {
		expect(pickEvent([a, b], { day: today, id: 'none' }, today)).toEqual({
			event: null,
			needsChoice: false
		});
		expect(pickEvent([a], { day: today, id: 'none' }, today).event).toBeNull();
	});
	it('a picked event that is no longer today is ignored', () => {
		expect(pickEvent([a, b], { day: today, id: 'gone' }, today).needsChoice).toBe(true);
		expect(pickEvent([a], { day: today, id: 'gone' }, today).event).toBe(a);
	});
	it('no events means no event and no question', () => {
		expect(pickEvent([], null, today)).toEqual({ event: null, needsChoice: false });
	});
});

describe('localEvents', () => {
	const entry = (op: SyncOp, state: QueueEntry['state'] = 'pending'): QueueEntry => ({
		id: op.id,
		op,
		createdAt: 1,
		state,
		message: null,
		attempts: 0
	});
	const ev = (id: string, date: string): SyncOp => ({
		kind: 'event',
		id,
		name: `Pop-up ${id}`,
		date,
		createdAt: 1
	});
	const added = { mode: 'added', rateBps: 825 } as const;

	it('pending event ops dated today, with the business tax', () => {
		expect(
			localEvents(
				[
					entry(ev('x', today)),
					entry(ev('y', '2026-11-26')),
					entry(ev('z', today), 'rejected'),
					entry({ kind: 'undo', id: 'u', saleId: 's' })
				],
				added,
				today
			)
		).toEqual([{ id: 'x', name: 'Pop-up x', tax: added, menu: [] }]);
	});
});
