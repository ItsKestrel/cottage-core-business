import { afterEach, describe, expect, it } from 'vitest';
import { readCalendarView, writeCalendarView } from '../../src/lib/calendar-view';

const g = globalThis as { localStorage?: unknown };

afterEach(() => {
	delete g.localStorage;
});

describe('calendar view pref', () => {
	it('is list until Month is chosen, and reads back what was written', () => {
		const data = new Map<string, string>();
		g.localStorage = {
			getItem: (k: string) => data.get(k) ?? null,
			setItem: (k: string, v: string) => void data.set(k, v)
		};
		expect(readCalendarView()).toBe('list');
		writeCalendarView('month');
		expect(data.get('calendarView')).toBe('month');
		expect(readCalendarView()).toBe('month');
		data.set('calendarView', 'week');
		expect(readCalendarView()).toBe('list');
	});

	it('survives storage that is missing or throws', () => {
		expect(readCalendarView()).toBe('list');
		expect(() => writeCalendarView('month')).not.toThrow();
		g.localStorage = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		};
		expect(readCalendarView()).toBe('list');
		expect(() => writeCalendarView('month')).not.toThrow();
	});
});
