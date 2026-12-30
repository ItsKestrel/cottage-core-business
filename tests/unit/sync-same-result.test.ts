// Every action, done on a device and then sent, leaves the same records on both sides.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changes } from '../../src/lib/core/db/schema';
import type { CoreDb } from '../../src/lib/core/db/types';
import type { Files } from '../../src/lib/core/files';
import { RULES } from '../../src/lib/sync/rules';
import { SYNCED } from '../../src/lib/sync/tables';
import { SYNC_VERSION, type DeviceAction } from '../../src/lib/sync/types';
import { upgradeAction } from '../../src/lib/sync/upgrade';
import { DAY, seedBusiness, type Business } from './helpers/business';
import { clientOf, copyTestDb, openTestDb } from './helpers/db';
import { memoryFiles } from './helpers/memory-files';
import { performOn, sendAll, testDevice } from './helpers/sync-device';
import { OTHER_SCENARIOS, SCENARIOS, type Scenario } from './helpers/sync-scenarios';

/** Everything a device has a copy of. */
export function synced(db: CoreDb): Record<string, unknown[]> {
	return Object.fromEntries(
		SYNCED.map(({ name, key }) => [
			name,
			clientOf(db)
				.prepare(`select * from "${name}" order by ${key.map((k) => `"${k}"`).join(', ')}`)
				.all()
		])
	);
}
async function filesOf(files: Files) {
	const out: Record<string, number[]> = {};
	for (const area of ['photos', 'receipts'] as const)
		for (const name of (await files.list(area)).sort())
			out[`${area}/${name}`] = [...(await files.read(area, name))!];
	return out;
}

it('every action that is sent has a scenario', () => {
	const sent = Object.keys(RULES).filter((k) => RULES[k].class !== 'local');
	expect(Object.keys(SCENARIOS).sort()).toEqual(sent.sort());
});

describe('the same records on both sides', () => {
	const all: Record<string, Scenario> = { ...SCENARIOS, ...OTHER_SCENARIOS };
	for (const [name, scenario] of Object.entries(all))
		it(name, async () => {
			const db = await openTestDb();
			const files = memoryFiles();
			const b = await seedBusiness(db, files);
			const d = await testDevice(db, files);
			await scenario(d, b);
			// It did something, so the comparison below is worth having.
			expect(await d.db.select().from(changes).all()).not.toHaveLength(0);
			const answers = await sendAll(db, files, d, { now: Date.now() + 2 * DAY });
			expect(answers.map(({ id: _id, ...a }) => a)).toEqual(
				answers.map(() => ({ outcome: 'applied', notices: [] }))
			);
			expect(synced(db)).toEqual(synced(d.db));
			expect(await filesOf(files)).toEqual(await filesOf(d.files));
		});
});

describe('actions saved by an earlier version', () => {
	const dir = join(__dirname, 'fixtures');
	const names = existsSync(dir)
		? readdirSync(dir).filter((n) => /^sync-actions-v\d+\.json$/.test(n))
		: [];
	type Saved = {
		db: string;
		files: Record<string, number[]>;
		business: Business;
		now: number;
		scenarios: Record<string, { actions: DeviceAction[]; uploads: Record<string, number[]> }>;
	};

	it.runIf(process.env.UPDATE_SYNC_FIXTURE === '1' && process.env.CORE_DRIVER !== 'proxy')(
		'are written',
		async () => {
			const db = await openTestDb();
			const files = memoryFiles();
			const business = await seedBusiness(db, files);
			const out: Saved = { db: '', files: await filesOf(files), business, now: 0, scenarios: {} };
			for (const [name, scenario] of Object.entries({ ...SCENARIOS, ...OTHER_SCENARIOS })) {
				const d = await testDevice(db, files);
				await scenario(d, business);
				out.scenarios[name] = {
					actions: d.queue,
					uploads: Object.fromEntries([...d.uploads].map(([k, v]) => [k, [...v]]))
				};
			}
			expect(Object.keys(out.scenarios).length).toBeGreaterThan(100);
			out.now = Date.now() + 2 * DAY;
			out.db = dumpSql(db);
			writeFileSync(join(dir, `sync-actions-v${SYNC_VERSION}.json`), `${JSON.stringify(out)}\n`);
		}
	);

	it('there are some, for this version too', () =>
		expect(names).toContain(`sync-actions-v${SYNC_VERSION}.json`));

	for (const file of names)
		it(`${file} are still accepted`, { timeout: 30_000 }, async () => {
			const saved = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Saved;
			const start = await openTestDb();
			clientOf(start).exec(saved.db);
			for (const [name, { actions, uploads }] of Object.entries(saved.scenarios)) {
				const db = await copyTestDb(start);
				const files = memoryFiles();
				for (const [path, bytes] of Object.entries(saved.files)) {
					const [area, name] = path.split('/') as ['photos' | 'receipts', string];
					await files.write(area, name, new Uint8Array(bytes));
				}
				const device = {
					id: 'phone-1',
					held: { ids: [], records: [] },
					uploads: new Map(Object.entries(uploads).map(([k, v]) => [k, new Uint8Array(v)]))
				};
				for (const a of actions) {
					const answer = await performOn(db, files, device, upgradeAction(a)!, { now: saved.now });
					expect([name, answer.outcome]).toEqual([name, 'applied']);
				}
			}
		});

	it('a newer version than ours is not', () => {
		const a = { version: SYNC_VERSION + 1 } as DeviceAction;
		expect(upgradeAction(a)).toBeNull();
	});
});

/** The rows as statements, so they go into the tables of a later version. */
function dumpSql(db: CoreDb): string {
	const c = clientOf(db);
	const lines = ['PRAGMA foreign_keys = OFF;'];
	for (const { name } of [...SYNCED, { name: 'users' }]) {
		const rows = c.prepare(`select * from "${name}"`).all() as Record<string, unknown>[];
		lines.push(`DELETE FROM "${name}";`);
		for (const r of rows) {
			const values = Object.values(r).map((v) =>
				v === null
					? 'NULL'
					: typeof v === 'number'
						? String(v)
						: `'${String(v).replaceAll("'", "''")}'`
			);
			lines.push(
				`INSERT INTO "${name}" (${Object.keys(r)
					.map((k) => `"${k}"`)
					.join(', ')}) VALUES (${values.join(', ')});`
			);
		}
	}
	return [...lines, 'PRAGMA foreign_keys = ON;'].join('\n');
}
