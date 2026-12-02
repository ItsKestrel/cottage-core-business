import type { AppDb } from '../db';
import { copyDir, readState } from './state';

/** An instant in the business time zone: "today 3:00 AM" or "Nov 27, 3:00 AM". */
export function whenText(at: number, tz: string, now = Date.now()): string {
	const day = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(t);
	const time = new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		hour: 'numeric',
		minute: '2-digit'
	}).format(at);
	if (day(at) === day(now)) return `today ${time}`;
	const date = new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		month: 'short',
		day: 'numeric'
	}).format(at);
	return `${date}, ${time}`;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The last backup's outcome. A failure after an older success (or with none) reads as failed. */
export function backupStatus(
	_db: AppDb,
	tz: string
): { state: 'ok' | 'failed' | 'never'; text: string; copy: string | null; failure: string | null } {
	const state = readState();
	const failedLast =
		state.lastFailureAt !== null &&
		(state.lastSuccessAt === null || state.lastFailureAt > state.lastSuccessAt);
	const copy =
		copyDir() === null || state.lastSuccessAt === null || state.copyOk === null
			? null
			: state.copyOk
				? 'Copied to NAS'
				: `Not copied to NAS: ${state.copyError ?? 'unknown error'}`;
	if (failedLast && state.lastFailureAt !== null) {
		const when = whenText(state.lastFailureAt, tz);
		return {
			state: 'failed',
			text: capitalise(when),
			copy,
			failure: `The backup at ${when} failed: ${state.lastFailure ?? 'unknown error'}`
		};
	}
	if (state.lastSuccessAt === null) return { state: 'never', text: 'Never', copy, failure: null };
	return {
		state: 'ok',
		text: capitalise(whenText(state.lastSuccessAt, tz)),
		copy,
		failure: null
	};
}
