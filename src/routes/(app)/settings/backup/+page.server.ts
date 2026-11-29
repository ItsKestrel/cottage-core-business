import { fail, redirect } from '@sveltejs/kit';
import {
	BackupBusyError,
	createBackup,
	isBackupRunning
} from '../../../../lib/server/backup/create';
import { listBackups } from '../../../../lib/server/backup/list';
import {
	confirmAction,
	KIND_LABEL,
	nameDateText,
	restoreAction
} from '../../../../lib/server/backup/restore-form';
import { backupsDir, copyDir, readState } from '../../../../lib/server/backup/state';
import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

const BUSY = 'A backup is already running';

const timeZone = () => getSettings(getDb())?.timezone ?? 'UTC';

/** "18 MB", "1.2 MB", "40 KB". */
function sizeText(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	if (mb >= 10) return `${Math.round(mb)} MB`;
	if (mb >= 1) return `${Math.round(mb * 10) / 10} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** An instant in the business time zone: "today 3:00 AM" or "Nov 27, 3:00 AM". */
function whenText(at: number, tz: string, now = Date.now()): string {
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

export const load: PageServerLoad = () => {
	const tz = timeZone();
	const state = readState();
	const failedLast =
		state.lastFailureAt !== null &&
		(state.lastSuccessAt === null || state.lastFailureAt > state.lastSuccessAt);
	const copyConfigured = copyDir() !== null;
	return {
		last: {
			when: state.lastSuccessAt === null ? null : whenText(state.lastSuccessAt, tz),
			ok: !failedLast,
			copy:
				!copyConfigured || state.lastSuccessAt === null || state.copyOk === null
					? null
					: state.copyOk
						? 'Copied to NAS'
						: `Not copied to NAS: ${state.copyError ?? 'unknown error'}`,
			failure:
				failedLast && state.lastFailureAt !== null
					? `The backup at ${whenText(state.lastFailureAt, tz)} failed: ${state.lastFailure ?? 'unknown error'}`
					: null
		},
		rows: listBackups({ allInstalls: false }).map((b) => ({
			name: b.name,
			dateText: nameDateText(b.ymd, b.hm),
			kindLabel: KIND_LABEL[b.kind],
			sizeText: sizeText(b.bytes),
			onNas: b.where === 'nas'
		})),
		localDir: backupsDir(),
		copyDir: copyDir(),
		copyConfigured,
		running: isBackupRunning()
	};
};

// This install's backups, dated in the business time zone.
const own = () => ({ allInstalls: false, date: { tz: timeZone() } });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const actions: Actions = {
	backup: async () => {
		try {
			const made = await createBackup('manual');
			return { action: 'backup', ok: true, name: made.name };
		} catch (e) {
			if (e instanceof BackupBusyError) return fail(409, { action: 'backup', message: BUSY });
			return fail(500, { action: 'backup', message: `Backup failed: ${message(e)}` });
		}
	},

	downloadNow: async () => {
		let name: string;
		try {
			name = (await createBackup('manual')).name;
		} catch (e) {
			if (e instanceof BackupBusyError) return fail(409, { action: 'backup', message: BUSY });
			return fail(500, { action: 'backup', message: `Backup failed: ${message(e)}` });
		}
		redirect(303, `/settings/backup/download/${encodeURIComponent(name)}`);
	},

	confirm: async ({ request }) => confirmAction(await request.formData(), own()),

	restore: async ({ request, cookies }) =>
		restoreAction(await request.formData(), cookies, { ...own(), freshInstall: false })
};
