import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb, rawClient, setBeforeMigrate } from '../../src/lib/server/db';
import { createOwner } from '../../src/lib/server/users';
import { createBackup } from '../../src/lib/server/backup/create';
import { setRestoring } from '../../src/lib/server/backup/flags';
import { tick } from '../../src/lib/server/backup/schedule';
import { backupsDir, readState } from '../../src/lib/server/backup/state';
import { makePending } from './helpers/make-pending';

const DAY = 24 * 60 * 60_000;
let dir: string;
const savedDataDir = process.env.DATA_DIR;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'cfa-sched-'));
	process.env.DATA_DIR = dir;
	delete process.env.BACKUP_COPY_DIR;
});
afterEach(() => {
	setRestoring(false);
	setBeforeMigrate(null);
	closeDb();
	if (savedDataDir === undefined) delete process.env.DATA_DIR;
	else process.env.DATA_DIR = savedDataDir;
	rmSync(dir, { recursive: true, force: true });
});

const addOwner = () =>
	createOwner(getDb(), {
		username: 'baker',
		displayName: 'Baker',
		password: 'password123',
		pin: '1234',
		businessName: 'Crumb & Co',
		currency: 'USD',
		timezone: 'UTC'
	});
const zips = (kind: string) => readdirSync(backupsDir()).filter((n) => n.endsWith(`-${kind}.zip`));

describe('tick', () => {
	it('does nothing without an owner', async () => {
		expect(await tick()).toBe('no-owner');
		expect(zips('daily')).toHaveLength(0);
	});

	it('makes a daily when none exists, then skips while it is fresh', async () => {
		await addOwner();
		const now = Date.now();
		expect(await tick(now)).toBe('made');
		expect(zips('daily')).toHaveLength(1);
		expect(await tick(now + 60_000)).toBe('skipped');
		expect(zips('daily')).toHaveLength(1);
	});

	it('catches up when the newest daily is 2 days old', async () => {
		await addOwner();
		await createBackup('daily');
		expect(await tick(Date.now() + 2 * DAY)).toBe('made');
		expect(zips('daily')).toHaveLength(2);
	});

	it("skips when today's daily exists", async () => {
		await addOwner();
		await createBackup('daily');
		expect(await tick()).toBe('skipped');
	});

	it('reports busy while a backup is running', async () => {
		await addOwner();
		// relies on acquire() being synchronous: the lock is held before createBackup yields
		const running = createBackup('manual');
		expect(await tick()).toBe('busy');
		await running;
	});

	it('reports busy during a restore', async () => {
		await addOwner();
		closeDb(); // a restore closes the database; a tick must not reopen it
		expect(existsSync(join(dir, 'app.db-wal'))).toBe(false);
		setRestoring(true);
		expect(await tick()).toBe('busy');
		// an open WAL-mode database leaves its -wal file behind
		expect(existsSync(join(dir, 'app.db-wal'))).toBe(false);
	});
});

describe('tick cleans stale uploads', () => {
	const HOUR = 60 * 60_000;
	function uploads() {
		const tmp = join(backupsDir(), '.tmp');
		mkdirSync(tmp, { recursive: true });
		const old = join(tmp, 'upload-1111111111111111.zip');
		const fresh = join(tmp, 'upload-2222222222222222.part');
		writeFileSync(old, 'x');
		writeFileSync(fresh, 'x');
		const twoHoursAgo = (Date.now() - 2 * HOUR) / 1000;
		utimesSync(old, twoHoursAgo, twoHoursAgo);
		return { old, fresh };
	}

	it('even when there is no owner', async () => {
		const { old, fresh } = uploads();
		expect(await tick()).toBe('no-owner');
		expect(existsSync(old)).toBe(false);
		expect(existsSync(fresh)).toBe(true);
	});

	it('even when a backup is running', async () => {
		await addOwner();
		const { old } = uploads();
		const running = createBackup('manual');
		expect(await tick()).toBe('busy');
		await running;
		expect(existsSync(old)).toBe(false);
	});

	it('but not during a restore', async () => {
		const { old } = uploads();
		setRestoring(true);
		expect(await tick()).toBe('busy');
		expect(existsSync(old)).toBe(true);
	});

	it('and a failing cleanup does not change the result', async () => {
		// a file where the temp folder should be makes the cleanup fail
		writeFileSync(join(backupsDir(), '.tmp'), 'in the way');
		expect(await tick()).toBe('no-owner');
	});
});

describe('before-update backup', () => {
	async function setUpPending() {
		await addOwner();
		makePending(rawClient(getDb()));
		closeDb();
	}

	it('is taken when a migration is pending', async () => {
		await setUpPending();
		getDb();
		expect(zips('before-update')).toHaveLength(1);
		expect(readState().beforeUpdateFailure).toBeNull();
	});

	it('a failing backup still migrates and records beforeUpdateFailure', async () => {
		await setUpPending();
		// a file where the temp folder should be makes the backup fail
		writeFileSync(join(backupsDir(), '.tmp'), 'in the way');
		const raw = rawClient(getDb());
		const column = raw
			.prepare(
				"SELECT COUNT(*) AS n FROM pragma_table_info('order_lines') WHERE name = 'set_aside_qty'"
			)
			.get() as { n: number };
		expect(column.n).toBe(1);
		expect(readState().beforeUpdateFailure).toBeTruthy();
		expect(zips('before-update')).toHaveLength(0);
	});
});
