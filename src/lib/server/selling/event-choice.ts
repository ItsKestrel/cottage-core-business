import type { Cookies } from '@sveltejs/kit';
import { ALLOW_INSECURE_HTTP } from '$app/env/private';
import { businessDate, localNoonUtc, todayYmd } from '../../dates';
import { cookieSecure } from '../auth/access';
import type { AppDb } from '../db';
import { eventsOn } from '../events/events';
import { getSettings } from '../settings';

/** Which event today's sales belong to: an event id, or `none`. Kept until the next business midnight. */
export const EVENT_COOKIE = 'sell-event';

export type EventChoice = {
	events: { id: string; name: string }[];
	/** The event sales are tagged with; null for no event or while a choice is pending. */
	event: { id: string; name: string } | null;
	/** Two or more events today and no choice made yet. */
	needsChoice: boolean;
};

/**
 * One event today is the one, unless the person chose `No event`. With several, the first visit
 * asks. A cookie naming an event that isn't today's (an old day, an archived event) is ignored.
 */
export function eventChoice(db: AppDb, cookie: string | undefined, now: number): EventChoice {
	const tz = getSettings(db)?.timezone ?? 'UTC';
	const events = eventsOn(db, todayYmd(tz, new Date(now))).map((e) => ({ id: e.id, name: e.name }));
	if (cookie === 'none') return { events, event: null, needsChoice: false };
	const chosen = events.find((e) => e.id === cookie);
	if (chosen) return { events, event: chosen, needsChoice: false };
	if (events.length === 1) return { events, event: events[0], needsChoice: false };
	return { events, event: null, needsChoice: events.length > 1 };
}

/** The start of the next business day, close enough for a cookie (noon tomorrow less 12 h). */
export function nextBusinessMidnight(timeZone: string, now: number): number {
	const d = businessDate(new Date(now), timeZone);
	return localNoonUtc(d.year, d.month, d.day + 1, timeZone) - 12 * 3_600_000;
}

export function setEventCookie(
	cookies: Cookies,
	url: URL,
	value: string,
	timeZone: string,
	now: number
) {
	cookies.set(EVENT_COOKIE, value, {
		httpOnly: true,
		sameSite: 'lax',
		path: '/sell',
		secure: cookieSecure(url, ALLOW_INSECURE_HTTP),
		expires: new Date(nextBusinessMidnight(timeZone, now))
	});
}
