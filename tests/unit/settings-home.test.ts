import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSession } from '../../src/lib/server/auth/session';
import { backupsDir, writeState } from '../../src/lib/server/backup/state';
import { backupStatus } from '../../src/lib/server/backup/status';
import { createOwner, createUser, disableUser } from '../../src/lib/server/users';
import { saveSavedDiscount, savePaymentType } from '../../src/lib/core/selling/setup';
import { addRecipeCategory } from '../../src/lib/core/recipes/categories';
import { updateSettings } from '../../src/lib/core/settings';
import { APP_VERSION, SOURCE_URL } from '../../src/lib/app-info';

let db: AppDb;
vi.mock('../../src/lib/server/db', async (orig) => ({
	...(await orig<typeof import('../../src/lib/server/db')>()),
	getDb: () => db
}));

import * as backend from '../../src/routes/(app)/settings/page.backend';
import { testEvent, testHost } from './helpers/event';
import { openDb, type AppDb } from '../../src/lib/server/db';

type Group = {
	title: string;
	rows: { label: string; value: string; href: string; state?: string }[];
};
const home = async () =>
	(
		(await backend.load(testEvent({ db, url: '/settings', host: testHost(db) }))) as {
			groups: Group[];
		}
	).groups;
const row = (groups: Group[], label: string) =>
	groups.flatMap((g) => g.rows).find((r) => r.label === label)!;

const saved = { DATA_DIR: process.env.DATA_DIR, COPY: process.env.BACKUP_COPY_DIR };
let ownerId: string;
beforeEach(async () => {
	process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'cfa-home-'));
	delete process.env.BACKUP_COPY_DIR;
	db = openDb(':memory:');
	ownerId = (
		await createOwner(db, {
			username: 'rosie',
			displayName: 'Rosie',
			password: 'password123',
			pin: '1234',
			businessName: "Rosie's Bakes",
			currency: 'USD',
			timezone: 'America/Chicago'
		})
	).id;
});
afterEach(() => {
	if (saved.DATA_DIR === undefined) delete process.env.DATA_DIR;
	else process.env.DATA_DIR = saved.DATA_DIR;
	if (saved.COPY === undefined) delete process.env.BACKUP_COPY_DIR;
	else process.env.BACKUP_COPY_DIR = saved.COPY;
});

describe('settings home', () => {
	it('home rows show current values', async () => {
		await updateSettings(db, { taxMode: 'added', taxRateBps: 825, barcodeLookup: true });
		const g = await home();
		expect(row(g, 'Name, currency, time zone').value).toBe("Rosie's Bakes · USD · America/Chicago");
		expect(row(g, 'Sales tax').value).toBe('Added · 8.25%');
		expect(row(g, 'Cost and margin').value).toBe('Last 3 purchases · warn under 30%');
		expect(row(g, 'Barcode name lookup').value).toBe('On');
		expect(row(g, 'Auto-lock').value).toBe('5 min · baking view 60 min');
		expect(row(g, 'Saved discounts').value).toBe('None');
		expect(row(g, 'Users').value).toBe('Just you');
		expect(row(g, 'Devices').value).toBe('0 signed in');
		expect(row(g, 'Change my PIN').href).toBe('/account/pin');
	});

	it('shows tax off, baking never, and discount/category counts', async () => {
		await updateSettings(db, { bakingLockMinutes: 0 });
		await saveSavedDiscount(db, { label: 'Regulars', kind: 'percent', value: 1000 });
		const g = await home();
		expect(row(g, 'Sales tax').value).toBe('Off');
		expect(row(g, 'Auto-lock').value).toBe('5 min · baking view never');
		expect(row(g, 'Saved discounts').value).toBe('1');
		expect(Number(row(g, 'Expense categories').value)).toBeGreaterThan(0);
	});

	it('lists payment types, with +N past three', async () => {
		for (const l of ['Zelle', 'Check', 'Gift card', 'Barter']) {
			await savePaymentType(db, { label: l, isCash: false });
		}
		const value = row(await home(), 'Payment types').value;
		expect(value).toMatch(/^[^,]+, [^,]+, [^,]+ \+\d+$/);
	});

	it('counts active users and devices as signed in', async () => {
		await createUser(db, {
			username: 'amy',
			displayName: 'A',
			password: 'helperpass1',
			areas: ['selling']
		});
		const b = await createUser(db, {
			username: 'bob',
			displayName: 'B',
			password: 'helperpass1',
			areas: ['selling']
		});
		await createUser(db, {
			username: 'cal',
			displayName: 'C',
			password: 'helperpass1',
			areas: ['selling']
		});
		disableUser(db, b.id);
		createSession(db, ownerId, { userAgent: 'A', now: Date.now() });
		const g = await home();
		expect(row(g, 'Users').value).toBe('3 users');
		expect(row(g, 'Devices').value).toBe('1 signed in');
	});

	it('home hrefs', async () => {
		const g = await home();
		const hrefs = Object.fromEntries(g.flatMap((x) => x.rows).map((r) => [r.label, r.href]));
		expect(hrefs).toEqual({
			'Name, currency, time zone': '/settings/business',
			'Sales tax': '/settings/money',
			'Cost and margin': '/settings/money',
			'Recipe categories': '/settings/recipe-categories',
			'Payment types': '/settings/payment-types',
			'Saved discounts': '/settings/discounts',
			'Expense categories': '/settings/categories',
			'Barcode name lookup': '/settings/expenses',
			Users: '/settings/users',
			'Auto-lock': '/settings/security',
			Devices: '/settings/devices',
			'Change my PIN': '/account/pin',
			'Change my password': '/account/password',
			'Last backup': '/settings/backup',
			'Source code': SOURCE_URL
		});
		expect(g.map((x) => x.title)).toEqual([
			'Business',
			'Money',
			'Kitchen',
			'Selling',
			'Expenses',
			'People and security',
			'Backup',
			'About'
		]);
	});

	it('a device with one user has no users, devices or password to manage', async () => {
		const people = async (singleUser: boolean) => {
			const host = { ...testHost(db), singleUser };
			const { groups } = await backend.load(testEvent({ db, url: '/settings', host }));
			return groups.find((g) => g.title === 'People and security')!.rows.map((r) => r.label);
		};
		expect(await people(true)).toEqual(['Auto-lock', 'Change my PIN']);
		expect(await people(false)).toEqual([
			'Users',
			'Auto-lock',
			'Devices',
			'Change my PIN',
			'Change my password'
		]);
		expect(testHost(db).singleUser).toBe(false);
	});

	it('About is last, with the version and a Source code link', async () => {
		const g = await home();
		expect(g.at(-1)).toEqual({
			title: 'About',
			rows: [{ label: 'Source code', value: `Version ${APP_VERSION}`, href: SOURCE_URL }]
		});
	});

	it('Kitchen row counts active recipe categories', async () => {
		expect(row(await home(), 'Recipe categories').value).toBe('None');
		await addRecipeCategory(db, 'Cookies');
		expect(row(await home(), 'Recipe categories').value).toBe('1 category');
		await addRecipeCategory(db, 'Breads');
		expect(row(await home(), 'Recipe categories').value).toBe('2 categories');
	});

	it('backup row reads Never with no backups', async () => {
		const r = row(await home(), 'Last backup');
		expect(r.value).toBe('Never');
		expect(r.state).toBeUndefined();
	});

	it('backup row reads failed when a failure follows an older success', async () => {
		writeState({
			lastSuccessAt: Date.UTC(2020, 0, 1, 9),
			lastFailureAt: Date.UTC(2020, 0, 2, 9),
			lastFailure: 'disk full'
		});
		const r = row(await home(), 'Last backup');
		expect(r.value.startsWith('✕ Failed')).toBe(true);
		expect(r.state).toBe('failed');
	});

	it('backup row shows a tick after a success', async () => {
		writeState({ lastSuccessAt: Date.now() });
		const r = row(await home(), 'Last backup');
		expect(r.value.startsWith('✓')).toBe(true);
		expect(r.state).toBe('ok');
	});

	it('backup row reads failed when the state file is unreadable', async () => {
		writeFileSync(join(backupsDir(), 'state.json'), '{not json');
		const r = row(await home(), 'Last backup');
		expect(r.value).toBe("Can't read backup status");
		expect(r.state).toBe('failed');
	});

	it('the old /settings default action is gone', () => {
		expect('actions' in backend).toBe(false);
	});
});

describe('backup status', () => {
	const tz = 'America/Chicago';
	it('reads never with no state', () => {
		expect(backupStatus(db, tz)).toMatchObject({ state: 'never', text: 'Never', failure: null });
	});
	it('reads failed when a failure follows an older success', () => {
		writeState({
			lastSuccessAt: Date.UTC(2020, 0, 1, 9),
			lastFailureAt: Date.UTC(2020, 0, 2, 9),
			lastFailure: 'disk full'
		});
		const s = backupStatus(db, tz);
		expect(s.state).toBe('failed');
		expect(s.text).toBe('Jan 2, 3:00 AM');
		expect(s.failure).toBe('The backup at Jan 2, 3:00 AM failed: disk full');
	});
	it('reads ok with a NAS copy', () => {
		process.env.BACKUP_COPY_DIR = mkdtempSync(join(tmpdir(), 'cfa-home-nas-'));
		writeState({ lastSuccessAt: Date.now(), copyOk: true });
		const s = backupStatus(db, tz);
		expect(s).toMatchObject({ state: 'ok', copy: 'Copied to NAS', failure: null });
		expect(s.text).toMatch(/^Today \d{1,2}:\d{2} [AP]M$/);
	});
});
