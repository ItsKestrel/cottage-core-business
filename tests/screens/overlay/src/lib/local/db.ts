// The test build's database: SQLite in the page's memory, empty again after a reload.
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { AREAS } from '../areas';
import * as schema from '../core/db/schema';
import type { CoreDb } from '../core/db/types';
import { updateSettings } from '../core/settings';
import type { User } from '../core/users';
import journal from '../../../drizzle/meta/_journal.json';

const migrations = import.meta.glob<string>('/drizzle/*.sql', {
	query: '?raw',
	import: 'default',
	eager: true
});

export const USER: User = {
	id: 'quinn',
	username: 'quinn',
	displayName: 'Quinn',
	areas: [...AREAS],
	hasPin: true,
	disabled: false
};

async function start(): Promise<CoreDb> {
	const SQL = await initSqlJs({ locateFile: () => wasmUrl });
	const sqlite = new SQL.Database();
	for (const { tag } of journal.entries) sqlite.exec(migrations[`/drizzle/${tag}.sql`]);
	sqlite.exec('PRAGMA foreign_keys = ON');
	const db = drizzle(
		async (query, params, method) => {
			const stmt = sqlite.prepare(query);
			try {
				stmt.bind(params);
				const rows: unknown[][] = [];
				while (stmt.step()) rows.push(stmt.get());
				// Later than the next microtask, as a real device's database would answer.
				await new Promise((r) => setTimeout(r));
				return { rows: method === 'get' ? (rows[0] as unknown[]) : method === 'run' ? [] : rows };
			} finally {
				stmt.free();
			}
		},
		{ schema }
	);
	await db.insert(schema.users).values({
		id: USER.id,
		username: USER.username,
		displayName: USER.displayName,
		areas: JSON.stringify(USER.areas),
		passwordHash: '',
		pinHash: '',
		createdAt: Date.now()
	});
	await updateSettings(db, { businessName: 'Test Bakery', currency: 'USD', timezone: 'UTC' });
	return db;
}

let started: Promise<CoreDb> | undefined;
export const openDb = () => (started ??= start());
