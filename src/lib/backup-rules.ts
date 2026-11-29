export type BackupKind = 'daily' | 'manual' | 'before-update' | 'before-restore';

export const KEEP: Record<BackupKind, number> = {
	daily: 14,
	manual: 10,
	'before-update': 5,
	'before-restore': 5
};

export type BackupName = {
	install: string;
	ymd: string;
	hm: string;
	kind: BackupKind;
	/** 1, or the counter a later backup in the same minute adds (`-2`, `-3`, ...). */
	seq: number;
	name: string;
};

const NAME_RE =
	/^cottage-backup-([0-9a-f]{8})-(\d{4}-\d{2}-\d{2})-(\d{4})-(daily|manual|before-update|before-restore)(?:-([2-9]|[1-9]\d{1,3}))?\.zip$/;

const DAILY_HOUR_HM = '0300';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Local date (YYYY-MM-DD) and time (HHMM) of an instant in the given time zone. */
function localParts(at: number, timeZone: string): { ymd: string; hm: string } {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	}).formatToParts(new Date(at));
	const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return {
		ymd: `${get('year')}-${get('month')}-${get('day')}`,
		hm: `${get('hour')}${get('minute')}`
	};
}

export function backupFileName(
	install: string,
	at: number,
	timeZone: string,
	kind: BackupKind,
	seq = 1
): string {
	const { ymd, hm } = localParts(at, timeZone);
	return `cottage-backup-${install}-${ymd}-${hm}-${kind}${seq > 1 ? `-${seq}` : ''}.zip`;
}

export function parseBackupName(name: string): BackupName | null {
	const m = NAME_RE.exec(name);
	if (!m) return null;
	const seq = m[5] ? Number(m[5]) : 1;
	return { install: m[1], ymd: m[2], hm: m[3], kind: m[4] as BackupKind, seq, name };
}

/** Newest first: by local date and time, then by the same-minute counter, then by name. */
export function newestFirst(a: BackupName, b: BackupName): number {
	const ka = a.ymd + a.hm;
	const kb = b.ymd + b.hm;
	if (ka !== kb) return ka < kb ? 1 : -1;
	if (a.seq !== b.seq) return b.seq - a.seq;
	return a.name < b.name ? 1 : a.name > b.name ? -1 : 0;
}

/** Names to delete so each kind keeps its newest KEEP[kind], never `justMade`, never everything. */
export function filesToPrune(names: string[], install: string, justMade: string): string[] {
	const mine = names.map(parseBackupName).filter((b): b is BackupName => b?.install === install);
	const groups = new Map<BackupKind, BackupName[]>();
	for (const b of mine) groups.set(b.kind, [...(groups.get(b.kind) ?? []), b]);

	const prune: string[] = [];
	for (const [kind, group] of groups) {
		group.sort(newestFirst);
		for (const b of group.slice(KEEP[kind])) if (b.name !== justMade) prune.push(b.name);
	}
	return prune.length >= mine.length ? [] : prune;
}

/**
 * A daily backup is due when none exists, the newest is over 24 hours old, or it is
 * 03:00 or later locally and the newest daily was made before today's 03:00.
 */
export function isDailyDue(lastDailyAt: number | null, now: number, timeZone: string): boolean {
	if (lastDailyAt === null) return true;
	if (now - lastDailyAt > DAY_MS) return true;
	const today = localParts(now, timeZone);
	if (today.hm < DAILY_HOUR_HM) return false;
	const last = localParts(lastDailyAt, timeZone);
	return last.ymd + last.hm < today.ymd + DAILY_HOUR_HM;
}

export function isSafeEntryPath(path: string): boolean {
	if (path.includes('\\') || path.includes(':') || path.startsWith('/')) return false;
	const segments = path.split('/');
	// '.', '..', and names Windows would silently trim ('a.', 'a ') are all refused
	if (segments.some((s) => s === '' || s.endsWith('.') || s.endsWith(' '))) return false;
	if (path === 'app.db' || path === 'manifest.json') return true;
	return segments.length > 1 && (segments[0] === 'receipts' || segments[0] === 'photos');
}
