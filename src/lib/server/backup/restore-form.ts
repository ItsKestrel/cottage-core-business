import { existsSync } from 'node:fs';
import type { BackupKind } from '../../backup-rules';
import { listBackups, readManifest } from './list';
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

/** A backup name's local date and time (already in the business time zone): "Nov 28, 3:00 AM". */
export function nameDateText(ymd: string, hm: string): string {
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

/** What the confirmation step shows, or null when the manifest is unreadable. */
export function restoreDetails(
	source: Source,
	path: string,
	date: { tz: string; nameZone?: boolean }
) {
	const m = readManifest(path);
	if (!m) return null;
	return {
		...source,
		dateText: fullDateText(m.createdAt, date.tz, date.nameZone),
		kindLabel: KIND_LABEL[m.kind],
		businessName: m.businessName,
		receipts: m.receipts,
		photos: m.photos
	};
}
