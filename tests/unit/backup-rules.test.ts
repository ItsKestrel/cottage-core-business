import { describe, expect, it } from 'vitest';
import {
	KEEP,
	backupFileName,
	filesToPrune,
	isDailyDue,
	isSafeEntryPath,
	parseBackupName,
	type BackupKind
} from '../../src/lib/backup-rules';

const TZ = 'America/Chicago';
// Chicago is UTC-6 on 2026-11-28 (CST)
const chi = (d: number, h: number, m: number) => Date.UTC(2026, 10, d, h + 6, m);

describe('backup names', () => {
	it('builds the file name in business-local time', () => {
		expect(backupFileName('ab12cd34', Date.UTC(2026, 10, 28, 9, 0), TZ, 'daily')).toBe(
			'cottage-backup-ab12cd34-2026-11-28-0300-daily.zip'
		);
	});

	it('round-trips every kind', () => {
		for (const kind of Object.keys(KEEP) as BackupKind[]) {
			const name = backupFileName('ab12cd34', Date.UTC(2026, 10, 28, 9, 0), TZ, kind);
			expect(parseBackupName(name)).toEqual({
				install: 'ab12cd34',
				ymd: '2026-11-28',
				hm: '0300',
				kind,
				seq: 1,
				name
			});
		}
	});

	it('adds a counter for a later backup in the same minute, and reads it back', () => {
		const at = Date.UTC(2026, 10, 28, 9, 0);
		expect(backupFileName('ab12cd34', at, TZ, 'before-restore', 1)).toBe(
			'cottage-backup-ab12cd34-2026-11-28-0300-before-restore.zip'
		);
		const name = backupFileName('ab12cd34', at, TZ, 'before-restore', 2);
		expect(name).toBe('cottage-backup-ab12cd34-2026-11-28-0300-before-restore-2.zip');
		expect(parseBackupName(name)).toMatchObject({ kind: 'before-restore', seq: 2 });
		expect(parseBackupName('cottage-backup-ab12cd34-2026-11-28-0300-daily-13.zip')?.seq).toBe(13);
		for (const bad of ['-0', '-1', '-02', '-x', '-'])
			expect(
				parseBackupName(`cottage-backup-ab12cd34-2026-11-28-0300-daily${bad}.zip`),
				bad
			).toBeNull();
	});

	it('returns null for names that do not match exactly', () => {
		expect(parseBackupName('cottage-backup-ab12cd34-2026-11-28-0300-weekly.zip')).toBeNull();
		expect(parseBackupName('notes.txt')).toBeNull();
		expect(parseBackupName('cottage-backup-ab12-2026-11-28-0300-daily.zip')).toBeNull();
	});
});

describe('filesToPrune', () => {
	const mk = (install: string, kind: BackupKind, i: number) =>
		`cottage-backup-${install}-2026-11-${String(i).padStart(2, '0')}-0300-${kind}.zip`;

	it('filesToPrune ignores other installs and other names', () => {
		const mine = [
			...Array.from({ length: 16 }, (_, i) => mk('ab12cd34', 'daily', i + 1)),
			mk('ab12cd34', 'manual', 1),
			...Array.from({ length: 6 }, (_, i) => mk('ab12cd34', 'before-update', i + 1))
		];
		const other = Array.from({ length: 20 }, (_, i) => mk('ffff0000', 'daily', i + 1));
		const result = filesToPrune([...other, 'readme.txt', ...mine], 'ab12cd34', mine[15]);
		expect(result.sort()).toEqual(
			[
				mk('ab12cd34', 'daily', 1),
				mk('ab12cd34', 'daily', 2),
				mk('ab12cd34', 'before-update', 1)
			].sort()
		);
	});

	it('never returns the file just made', () => {
		const names = Array.from({ length: 16 }, (_, i) => mk('ab12cd34', 'daily', i + 1));
		const result = filesToPrune(names, 'ab12cd34', names[0]);
		expect(result).not.toContain(names[0]);
		expect(result).toEqual([names[1]]);
	});

	it('orders same-minute backups by their counter', () => {
		const at = (seq: number) =>
			backupFileName('ab12cd34', Date.UTC(2026, 10, 28, 9, 0), TZ, 'before-restore', seq);
		// by name alone the first (no counter) would look newest and -10 oldest
		const names = [at(10), at(2), at(1), at(4), at(5), at(3)];
		expect(filesToPrune(names, 'ab12cd34', at(10))).toEqual([at(1)]);
		const older = mk('ab12cd34', 'before-restore', 1);
		expect(filesToPrune([older, ...names], 'ab12cd34', at(10)).sort()).toEqual(
			[older, at(1)].sort()
		);
	});

	it('never removes every backup of this install', () => {
		expect(filesToPrune([mk('ab12cd34', 'daily', 1)], 'ab12cd34', 'something-else.zip')).toEqual(
			[]
		);
	});
});

describe('isDailyDue', () => {
	it('is due when there is no daily yet', () => {
		expect(isDailyDue(null, chi(28, 12, 0), TZ)).toBe(true);
	});
	it('is due at 03:00 when the last daily was before today 03:00', () => {
		expect(isDailyDue(chi(28, 2, 59), chi(28, 3, 0), TZ)).toBe(true);
	});
	it('is not due when today already has its 03:00 daily', () => {
		expect(isDailyDue(chi(28, 3, 0), chi(28, 23, 0), TZ)).toBe(false);
	});
	it('is due when the last daily is over 24 hours old', () => {
		expect(isDailyDue(chi(27, 1, 0), chi(28, 2, 0), TZ)).toBe(true);
	});
	it('is not due before 03:00 when last was last night', () => {
		expect(isDailyDue(chi(27, 22, 0), chi(28, 2, 0), TZ)).toBe(false);
	});
});

describe('isSafeEntryPath', () => {
	it('allows the known entries', () => {
		for (const p of ['app.db', 'manifest.json', 'receipts/a/b.jpg', 'photos/x.webp'])
			expect(isSafeEntryPath(p), p).toBe(true);
	});
	it('refuses unsafe paths', () => {
		for (const p of [
			'../app.db',
			'/etc/x',
			'receipts/../../x',
			'receipts\\x',
			'C:/x',
			'other/x',
			'receipts//x',
			'receipts/./x.jpg',
			'./app.db',
			'receipts/x.jpg.',
			'receipts/x.jpg ',
			'photos/a./b.webp',
			'photos/a /b.webp'
		])
			expect(isSafeEntryPath(p), p).toBe(false);
	});
});
