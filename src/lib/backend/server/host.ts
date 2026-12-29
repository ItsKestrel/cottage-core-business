import { asc } from 'drizzle-orm';
import { users } from '../../core/db/schema';
import { businessDate, ymdText } from '../../dates';
import { listSessions, pinAttemptsRemaining, unlockWithPin } from '../../server/auth/session';
import { copyDir, readState, STATE_UNREADABLE, BackupStateError } from '../../server/backup/state';
import { backupStatus } from '../../server/backup/status';
import type { AppDb } from '../../server/db';
import { VIEW_COOKIE } from '../../view-pref';
import type { Host } from '../types';

/** The cookies a device keeps as preferences, the only ones backend code can read. Add names here. */
export const DEVICE_PREF_NAMES: readonly string[] = [VIEW_COOKIE];

const BACKUP_STALE_MS = 48 * 3_600_000;
const LOCALE = 'en-US';

/** Plain-language warnings for the Backups card; empty when backups are healthy. */
function backupWarnings(db: AppDb, timezone: string): string[] {
	let state;
	try {
		state = readState();
	} catch {
		return [STATE_UNREADABLE];
	}
	const now = Date.now();
	const out: string[] = [];
	const firstUser = db
		.select({ createdAt: users.createdAt })
		.from(users)
		.orderBy(asc(users.createdAt))
		.get();
	if (state.lastSuccessAt !== null) {
		if (now - state.lastSuccessAt > BACKUP_STALE_MS) {
			const d = businessDate(new Date(state.lastSuccessAt), timezone);
			const ymd = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
			out.push(`Backups haven't run since ${ymdText(ymd, LOCALE)}`);
		}
	} else if (firstUser && now - firstUser.createdAt > BACKUP_STALE_MS) {
		out.push("Backups haven't run yet");
	}
	// a failed before-update backup records the same failure twice; it is told once, below
	const sameAsBeforeUpdate =
		state.beforeUpdateFailure !== null && state.lastFailure === state.beforeUpdateFailure;
	if (
		state.lastFailureAt !== null &&
		state.lastFailureAt > (state.lastSuccessAt ?? 0) &&
		!sameAsBeforeUpdate
	)
		out.push(`Last backup failed: ${state.lastFailure ?? 'unknown error'}`);
	if (copyDir() && state.copyOk === false) out.push("Couldn't copy the backup to your NAS");
	if (state.beforeUpdateFailure)
		out.push(`The backup before the last update failed: ${state.beforeUpdateFailure}`);
	return out;
}

/** The request's session: its id, and how to sign the device out (clear its cookie). */
export type HostSession = { id: string; signOut(): void };

/** The web server's view of its backups, signed-in devices and the request's session. */
export function serverHost(
	db: AppDb,
	devicePref: (name: string) => string | undefined = () => undefined,
	session: HostSession | null = null
): Host {
	return {
		backupWarnings: (timezone) => backupWarnings(db, timezone),
		backupStatus(timezone) {
			try {
				return backupStatus(db, timezone);
			} catch (e) {
				if (e instanceof BackupStateError) return null;
				throw e;
			}
		},
		singleUser: false,
		signedInDevices: () => listSessions(db).length,
		devicePref: (name) => (DEVICE_PREF_NAMES.includes(name) ? devicePref(name) : undefined),
		async checkPin(pin) {
			if (!session) return 'signed_out';
			const result = await unlockWithPin(db, session.id, pin, Date.now());
			if (result === 'signed_out') session.signOut();
			return result === 'unlocked' ? 'ok' : result;
		},
		pinTriesLeft: () => (session ? pinAttemptsRemaining(db, session.id) : 0)
	};
}
