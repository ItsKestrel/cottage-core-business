import { statSync } from 'node:fs';
import { isDailyDue } from '../../backup-rules';
import { getDb } from '../db';
import { getSettings, hasOwner } from '../settings';
import { BackupBusyError, createBackup } from './create';
import { isRestoring } from './flags';
import { listBackups } from './list';
import { cleanStaleUploads } from './upload';

export type TickResult = 'made' | 'skipped' | 'busy' | 'no-owner' | 'failed';

/**
 * When the newest daily backup was made: its file's modified time (the name only has
 * minutes in business-local time, and a copy-only backup keeps its time too).
 */
function newestDailyAt(): number | null {
	const newest = listBackups({ allInstalls: false }).find((b) => b.kind === 'daily');
	if (!newest) return null;
	try {
		return statSync(newest.path).mtimeMs;
	} catch {
		return null;
	}
}

/** One scheduler pass: make the daily backup if it is due. Never throws. */
export async function tick(now: number = Date.now()): Promise<TickResult> {
	// a restore closes the database; getDb() would reopen it mid-swap
	if (isRestoring()) return 'busy';
	// unfinished or unrestored uploads go after an hour, whatever else this tick does
	try {
		cleanStaleUploads(now);
	} catch {
		// tried again next minute
	}
	try {
		const db = getDb();
		if (!hasOwner(db)) return 'no-owner';
		const timeZone = getSettings(db)?.timezone ?? 'UTC';
		if (!isDailyDue(newestDailyAt(), now, timeZone)) return 'skipped';
		await createBackup('daily', { now });
		return 'made';
	} catch (e) {
		// a failed backup is already recorded in the backup state
		return e instanceof BackupBusyError ? 'busy' : 'failed';
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Check once a minute (and now); safe to call more than once. */
export function startScheduler(): void {
	if (timer || process.env.VITEST) return;
	timer = setInterval(() => void tick(), 60_000);
	timer.unref();
	void tick();
}
