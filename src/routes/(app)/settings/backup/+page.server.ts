import { fail, redirect } from '@sveltejs/kit';
import { existsSync, rmSync } from 'node:fs';
import type { BackupKind } from '../../../../lib/backup-rules';
import { clearSessionCookie } from '../../../../lib/server/auth/cookies';
import {
	BackupBusyError,
	createBackup,
	isBackupRunning
} from '../../../../lib/server/backup/create';
import { listBackups, readManifest } from '../../../../lib/server/backup/list';
import { restoreBackup, RestoreError } from '../../../../lib/server/backup/restore';
import { backupsDir, copyDir, readState } from '../../../../lib/server/backup/state';
import { isUploadId, uploadPath } from '../../../../lib/server/backup/upload';
import { getDb } from '../../../../lib/server/db';
import { getSettings } from '../../../../lib/server/settings';
import type { Actions, PageServerLoad } from './$types';

const KIND_LABEL: Record<BackupKind, string> = {
	daily: 'Daily',
	manual: 'Manual',
	'before-update': 'Before update',
	'before-restore': 'Before restore'
};

const BUSY = 'A backup is already running';

const timeZone = () => getSettings(getDb())?.timezone ?? 'UTC';

/** "18 MB", "1.2 MB", "40 KB". */
function sizeText(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	if (mb >= 10) return `${Math.round(mb)} MB`;
	if (mb >= 1) return `${Math.round(mb * 10) / 10} MB`;
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** A backup name's local date and time (already in the business time zone): "Nov 28, 3:00 AM". */
function nameDateText(ymd: string, hm: string): string {
	const [y, m, d] = ymd.split('-').map(Number);
	const at = Date.UTC(y, m - 1, d, Number(hm.slice(0, 2)), Number(hm.slice(2)));
	return new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(at);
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

/** A manifest's ISO date in the business time zone: "Nov 28, 2026, 3:00 AM". */
function fullDateText(iso: string, tz: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return iso;
	return new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(at);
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

type Source = { name: string; uploadId: null } | { name: null; uploadId: string };

/** The zip a form names: a listed backup by name, or a finished upload by id. */
function resolveSource(data: FormData): { source: Source; path: string } | null {
	const name = data.get('name');
	const uploadId = data.get('uploadId');
	if (typeof name === 'string' && name !== '') {
		const found = listBackups({ allInstalls: false }).find((b) => b.name === name);
		return found ? { source: { name, uploadId: null }, path: found.path } : null;
	}
	if (typeof uploadId === 'string' && isUploadId(uploadId)) {
		const path = uploadPath(uploadId);
		return existsSync(path) ? { source: { name: null, uploadId }, path } : null;
	}
	return null;
}

const GONE = "That backup isn't there any more. Choose it again.";

function confirmation(source: Source, path: string) {
	const m = readManifest(path);
	if (!m) return null;
	return {
		...source,
		dateText: fullDateText(m.createdAt, timeZone()),
		kindLabel: KIND_LABEL[m.kind],
		businessName: m.businessName,
		receipts: m.receipts,
		photos: m.photos
	};
}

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

	confirm: async ({ request }) => {
		const found = resolveSource(await request.formData());
		if (!found) return fail(404, { action: 'confirm', message: GONE });
		const confirm = confirmation(found.source, found.path);
		if (!confirm)
			return fail(400, {
				action: 'confirm',
				message: 'This file is not a valid backup: its manifest.json is unreadable.'
			});
		return { action: 'confirm', confirm };
	},

	restore: async ({ request, cookies }) => {
		const data = await request.formData();
		const found = resolveSource(data);
		if (!found) return fail(404, { action: 'restore', message: GONE });
		const confirm = confirmation(found.source, found.path);
		if (data.get('confirmText') !== 'RESTORE')
			return fail(400, { action: 'restore', message: 'Type RESTORE to confirm.', confirm });

		let createdAt: string;
		try {
			createdAt = (await restoreBackup(found.path, { freshInstall: false })).createdAt;
		} catch (e) {
			if (e instanceof RestoreError)
				return fail(400, { action: 'restore', message: e.message, confirm });
			throw e;
		}
		if (found.source.uploadId) rmSync(found.path, { force: true });
		clearSessionCookie(cookies);
		redirect(303, `/login?restored=${encodeURIComponent(createdAt)}`);
	}
};
