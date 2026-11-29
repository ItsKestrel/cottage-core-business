import { fail, redirect, type Cookies } from '@sveltejs/kit';
import { existsSync, rmSync } from 'node:fs';
import { parseBackupName, type BackupKind } from '../../backup-rules';
import { clearSessionCookie } from '../auth/cookies';
import { listBackups, readManifest } from './list';
import { restoreBackup, RestoreError } from './restore';
import { isUploadId, uploadPath } from './upload';

// Shared by Settings → Backup and the first-run restore page.

export const KIND_LABEL: Record<BackupKind, string> = {
	daily: 'Daily',
	manual: 'Manual',
	'before-update': 'Before update',
	'before-restore': 'Before restore'
};

export const GONE = "That backup isn't there any more. Choose it again.";
export const UNREADABLE = 'This file is not a valid backup: its manifest.json is unreadable.';

/**
 * A backup name's local date and time (already in the business time zone of the install that
 * made it): "Nov 28, 3:00 AM", or "Nov 28, 2026, 3:00 AM" with the year.
 */
export function nameDateText(ymd: string, hm: string, withYear = false): string {
	const [y, m, d] = ymd.split('-').map(Number);
	const at = Date.UTC(y, m - 1, d, Number(hm.slice(0, 2)), Number(hm.slice(2)));
	return new Intl.DateTimeFormat('en-US', {
		timeZone: 'UTC',
		month: 'short',
		day: 'numeric',
		...(withYear ? { year: 'numeric' as const } : {}),
		hour: 'numeric',
		minute: '2-digit'
	}).format(at);
}

/** A manifest's ISO date: "Nov 28, 2026, 3:00 AM", with the zone named when asked ("… AM UTC"). */
export function fullDateText(iso: string, tz: string, nameZone = false): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return iso;
	return new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		...(nameZone ? { timeZoneName: 'short' as const } : {})
	}).format(at);
}

export type Source = { name: string; uploadId: null } | { name: null; uploadId: string };

/** The zip a form names: a listed backup by name, or a finished upload by id. */
export function resolveSource(
	data: FormData,
	opts: { allInstalls: boolean }
): { source: Source; path: string } | null {
	const name = data.get('name');
	const uploadId = data.get('uploadId');
	if (typeof name === 'string' && name !== '') {
		const found = listBackups(opts).find((b) => b.name === name);
		return found ? { source: { name, uploadId: null }, path: found.path } : null;
	}
	if (typeof uploadId === 'string' && isUploadId(uploadId)) {
		const path = uploadPath(uploadId);
		return existsSync(path) ? { source: { name: null, uploadId }, path } : null;
	}
	return null;
}

/**
 * How the confirmation dates a backup: in a time zone (the zone named when asked), or, with
 * `fromName`, by the listed backup's name like the list does (an upload has no name, so it
 * falls back to the time zone).
 */
export type DateStyle = { tz: string; nameZone?: boolean; fromName?: boolean };

/** What the confirmation step shows, or null when the manifest is unreadable. */
export function restoreDetails(source: Source, path: string, date: DateStyle) {
	const m = readManifest(path);
	if (!m) return null;
	const named = date.fromName && source.name ? parseBackupName(source.name) : null;
	return {
		...source,
		dateText: named
			? nameDateText(named.ymd, named.hm, true)
			: fullDateText(m.createdAt, date.tz, date.nameZone),
		kindLabel: KIND_LABEL[m.kind],
		businessName: m.businessName,
		receipts: m.receipts,
		photos: m.photos
	};
}

type FormOpts = { allInstalls: boolean; date: DateStyle };

/** The ?/confirm action: the chosen backup's details, or why it can't be shown. */
export function confirmAction(data: FormData, opts: FormOpts) {
	const found = resolveSource(data, opts);
	if (!found) return fail(404, { action: 'confirm', message: GONE });
	const confirm = restoreDetails(found.source, found.path, opts.date);
	if (!confirm) return fail(400, { action: 'confirm', message: UNREADABLE });
	return { action: 'confirm', confirm };
}

/**
 * The ?/restore action: restores the chosen backup and redirects to sign in, or fails with why.
 * Call it straight after any access check: nothing here is awaited before `restoreBackup`.
 */
export async function restoreAction(
	data: FormData,
	cookies: Cookies,
	opts: FormOpts & { freshInstall: boolean }
) {
	const found = resolveSource(data, opts);
	if (!found) return fail(404, { action: 'restore', message: GONE });
	const confirm = restoreDetails(found.source, found.path, opts.date);
	if (data.get('confirmText') !== 'RESTORE')
		return fail(400, { action: 'restore', message: 'Type RESTORE to confirm.', confirm });

	let createdAt: string;
	try {
		createdAt = (await restoreBackup(found.path, { freshInstall: opts.freshInstall })).createdAt;
	} catch (e) {
		if (e instanceof RestoreError)
			return fail(400, { action: 'restore', message: e.message, confirm });
		throw e;
	}
	if (found.source.uploadId) rmSync(found.path, { force: true });
	clearSessionCookie(cookies);
	redirect(303, `/login?restored=${encodeURIComponent(createdAt)}`);
}
