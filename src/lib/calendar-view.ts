/** The calendar's List or Month view, remembered on this device. */
export type CalendarView = 'list' | 'month';

const KEY = 'calendarView';

/** The stored view, or 'list' when there is none, it is bad, or storage is unavailable. */
export function readCalendarView(): CalendarView {
	try {
		return globalThis.localStorage?.getItem(KEY) === 'month' ? 'month' : 'list';
	} catch {
		return 'list';
	}
}

/** Remembers the view. Storage that is missing, full or blocked is ignored. */
export function writeCalendarView(v: CalendarView): void {
	try {
		globalThis.localStorage?.setItem(KEY, v);
	} catch {
		// Not remembered; the view still switches.
	}
}
