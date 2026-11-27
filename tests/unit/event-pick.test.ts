import { pickEvent, type TodayEvent } from '../../src/lib/event-pick';

const tax = { mode: 'off', rateBps: 0 } as const;
const a: TodayEvent = { id: 'a', name: 'Morning market', tax };
const b: TodayEvent = { id: 'b', name: 'Evening fair', tax };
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
