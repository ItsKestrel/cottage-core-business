import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDailyDue, newestFirst, parseBackupName, type BackupName } from '../../backup-rules';
import { getDb } from '../db';
import { takeDueSupplies } from '../../core/events/supplies';
import { todayYmd } from '../../dates';
import { getSettings, hasOwner } from '../../core/settings';
import { BackupBusyError, createBackup, isBackupRunning } from './create';
import { isRestoring } from './flags';
import { backupsDir, readState } from './state';
import { cleanStaleTemp } from './upload';
import { pruneSync } from '../../sync/history';
import { serverFiles } from '../files';
import { cleanUploads } from '../sync/uploads';
import { runExclusive } from '../../core/db/lock';

/** Edit history and what syncing no longer needs are tidied once a day. */
const PRUNE_EVERY = 86_400_000;
let prunedAt = 0;

export type TickResult = 'made' | 'skipped' | 'busy' | 'no-owner' | 'failed';

/**
 * When this install's newest local daily backup was made: its file's modified time (the name
 * only has minutes in business-local time). Only the local folder is read: a NAS share is not
 * touched every minute, and a daily missing locally is made again.
 */
function newestDailyAt(): number | null {
	const install = readState().installId.slice(0, 8);
	const folder = backupsDir();
	const dailies = readdirSync(folder)
		.map(parseBackupName)
		.filter((b): b is BackupName => b?.install === install && b.kind === 'daily')
		.sort(newestFirst);
	for (const b of dailies) {
		try {
			const st = statSync(join(folder, b.name));
			if (st.isFile()) return st.mtimeMs;
		} catch {
			// removed meanwhile
		}
	}
	return null;
}

/** One scheduler pass: make the daily backup if it is due. Never throws. */
export async function tick(now: number = Date.now()): Promise<TickResult> {
	// a restore closes the database; getDb() would reopen it mid-swap
	if (isRestoring()) return 'busy';
	// unfinished or unrestored uploads, and any other temporary file, go after an hour, whatever
	// else this tick does; a running backup's own temporary files are left alone
	try {
		cleanStaleTemp(now, { all: !isBackupRunning() });
	} catch {
		// tried again next minute
	}
	try {
		// Like a request: never in the middle of another one's database work.
		return await runExclusive(async () => {
			const db = getDb();
			if (!(await hasOwner(db))) return 'no-owner';
			const timeZone = (await getSettings(db))?.timezone ?? 'UTC';
			// From an event's day on, its planned supplies come out of stock.
			try {
				await takeDueSupplies(db, todayYmd(timeZone, new Date(now)), now);
			} catch {
				// tried again next minute
			}
			if (now - prunedAt >= PRUNE_EVERY || now < prunedAt) {
				try {
					await pruneSync(db, serverFiles(), now);
					cleanUploads(now);
					prunedAt = now;
				} catch {
					// tried again next minute
				}
			}
			if (!isDailyDue(newestDailyAt(), now, timeZone)) return 'skipped';
			await createBackup('daily', { now });
			return 'made';
		});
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
