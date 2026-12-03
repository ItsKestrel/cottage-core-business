import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb } from '../../src/lib/server/db';

const MIGRATIONS = resolve(process.cwd(), 'drizzle');

it('upgrades a Stage 1 database in place', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		// A migrations folder holding only the Stage 1 migration (0000) and its journal entry.
		const stage1 = join(dir, 'stage1');
		mkdirSync(join(stage1, 'meta'), { recursive: true });
		const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'));
		const first = journal.entries[0];
		expect(first.tag).toMatch(/^0000_/);
		writeFileSync(
			join(stage1, 'meta', '_journal.json'),
			JSON.stringify({ ...journal, entries: [first] })
		);
		copyFileSync(join(MIGRATIONS, `${first.tag}.sql`), join(stage1, `${first.tag}.sql`));

		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: stage1 });
		sqlite
			.prepare(
				`insert into settings (id, business_name, currency, timezone, auto_lock_minutes, updated_at)
				 values (1, 'Old Bakery', 'USD', 'UTC', 5, 1)`
			)
			.run();
		sqlite.close();

		const db = openDb(file);
		const raw = (db as unknown as { $client: Database.Database }).$client;
		try {
			const s = raw.prepare('select business_name, cost_window from settings').get() as {
				business_name: string;
				cost_window: number;
			};
			expect(s).toEqual({ business_name: 'Old Bakery', cost_window: 3 });
			const tables = (
				raw.prepare("select name from sqlite_master where type = 'table'").all() as {
					name: string;
				}[]
			).map((t) => t.name);
			expect(tables).toEqual(expect.arrayContaining(['items', 'packages', 'stock_movements']));
			const cols = (
				raw.prepare('pragma table_info(stock_movements)').all() as { name: string }[]
			).map((c) => c.name);
			expect(cols).toContain('counted_base');
		} finally {
			raw.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('has the client_submissions idempotency table', () => {
	const db = openDb(':memory:');
	const raw = (db as unknown as { $client: Database.Database }).$client;
	const cols = (
		raw.prepare('pragma table_info(client_submissions)').all() as { name: string }[]
	).map((c) => c.name);
	expect(cols).toEqual(['id', 'kind', 'result', 'created_at']);
});

it('seeds the ten default expense categories on a fresh database', () => {
	const db = openDb(':memory:');
	const raw = (db as unknown as { $client: Database.Database }).$client;
	const rows = raw
		.prepare('select name, system_kind from expense_categories order by sort_order')
		.all() as { name: string; system_kind: string | null }[];
	expect(rows.map((r) => r.name)).toEqual([
		'Ingredients',
		'Packaging',
		'Supplies',
		'Equipment',
		'Booth & event fees',
		'Permits & licenses',
		'Mileage & travel',
		'Marketing',
		'Fees & subscriptions',
		'Other'
	]);
	expect(rows.map((r) => r.system_kind)).toEqual([
		'ingredient',
		'packaging',
		'supply',
		null,
		null,
		null,
		null,
		null,
		null,
		null
	]);
});

it('keeps Stage 2 rows through the Stage 3 migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const old = join(dir, 'old');
		mkdirSync(join(old, 'meta'), { recursive: true });
		const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'));
		const before = journal.entries.slice(0, 3);
		expect(before[2].tag).toMatch(/^0002_/);
		writeFileSync(
			join(old, 'meta', '_journal.json'),
			JSON.stringify({ ...journal, entries: before })
		);
		for (const e of before)
			copyFileSync(join(MIGRATIONS, `${e.tag}.sql`), join(old, `${e.tag}.sql`));
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: old });
		sqlite
			.prepare(
				`insert into items (id, name, name_key, kind, dimension, display_unit, on_hand_base, avg_cost_cents_per_base, created_at)
				 values ('i1', 'Flour', 'flour', 'ingredient', 'mass', 'g', 5, 1, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into stock_movements (id, item_id, type, qty_base, occurred_at, created_at)
				 values ('m1', 'i1', 'opening', 5, 1, 1)`
			)
			.run();
		sqlite.close();

		const db = openDb(file);
		const raw = (db as unknown as { $client: Database.Database }).$client;
		try {
			expect(raw.prepare('select count(*) as n from stock_movements').get()).toEqual({ n: 1 });
			expect(raw.prepare('select count(*) as n from expense_categories').get()).toEqual({ n: 10 });
			const cols = (
				raw.prepare('pragma table_info(stock_movements)').all() as { name: string }[]
			).map((c) => c.name);
			expect(cols).toContain('expense_line_id');
		} finally {
			raw.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('keeps Stage 3 rows through the Stage 4 migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const old = join(dir, 'old');
		mkdirSync(join(old, 'meta'), { recursive: true });
		const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'));
		const before = journal.entries.slice(0, 5);
		expect(before[4].tag).toMatch(/^0004_/);
		writeFileSync(
			join(old, 'meta', '_journal.json'),
			JSON.stringify({ ...journal, entries: before })
		);
		for (const e of before)
			copyFileSync(join(MIGRATIONS, `${e.tag}.sql`), join(old, `${e.tag}.sql`));
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: old });
		sqlite
			.prepare(
				`insert into items (id, name, name_key, kind, dimension, display_unit, on_hand_base, avg_cost_cents_per_base, created_at)
				 values ('i1', 'Flour', 'flour', 'ingredient', 'mass', 'g', 5, 1, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into packages (id, item_id, label, size_base, created_at)
				 values ('p1', 'i1', '5 lb', 2267.96, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into settings (id, business_name, currency, timezone, auto_lock_minutes, updated_at)
				 values (1, 'Old Bakery', 'USD', 'UTC', 5, 1)`
			)
			.run();
		sqlite.close();

		const db = openDb(file);
		const raw = (db as unknown as { $client: Database.Database }).$client;
		try {
			const s = raw.prepare('select barcode_lookup from settings').get() as {
				barcode_lookup: number;
			};
			expect(s.barcode_lookup === 0).toBe(true);
			expect(raw.prepare('select label from packages where id = ?').get('p1')).toEqual({
				label: '5 lb'
			});
			expect(raw.prepare('select count(*) as n from package_barcodes').get()).toEqual({ n: 0 });
		} finally {
			raw.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('keeps Stage 4 rows through the Stage 5a migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const old = join(dir, 'old');
		mkdirSync(join(old, 'meta'), { recursive: true });
		const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'));
		const before = journal.entries.slice(0, 6);
		expect(before[5].tag).toMatch(/^0005_/);
		writeFileSync(
			join(old, 'meta', '_journal.json'),
			JSON.stringify({ ...journal, entries: before })
		);
		for (const e of before)
			copyFileSync(join(MIGRATIONS, `${e.tag}.sql`), join(old, `${e.tag}.sql`));
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: old });
		sqlite
			.prepare(
				`insert into settings (id, business_name, currency, timezone, auto_lock_minutes, updated_at)
				 values (1, 'Old Bakery', 'USD', 'UTC', 5, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into users (id, username, display_name, role, password_hash, created_at)
				 values ('u1', 'quinn', 'Quinn', 'owner', 'x', 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into sessions (id, user_id, device_label, user_agent, created_at, last_seen_at, expires_at)
				 values ('s1', 'u1', 'Phone', 'UA', 1, 2, 3)`
			)
			.run();
		sqlite
			.prepare(
				`insert into items (id, name, name_key, kind, dimension, display_unit, on_hand_base, avg_cost_cents_per_base, created_at)
				 values ('i1', 'Flour', 'flour', 'ingredient', 'mass', 'g', 5, 1, 1)`
			)
			.run();
		sqlite.close();

		const db = openDb(file);
		const raw = (db as unknown as { $client: Database.Database }).$client;
		try {
			expect(
				raw.prepare('select margin_warning_percent, baking_lock_minutes from settings').get()
			).toEqual({ margin_warning_percent: 30, baking_lock_minutes: 60 });
			expect(raw.prepare('select id, last_seen_at, baking_seen_at from sessions').get()).toEqual({
				id: 's1',
				last_seen_at: 2,
				baking_seen_at: null
			});
			expect(raw.prepare('select name from items where id = ?').get('i1')).toEqual({
				name: 'Flour'
			});
			for (const t of ['products', 'recipes', 'recipe_containers', 'recipe_lines'])
				expect(raw.prepare(`select count(*) as n from ${t}`).get()).toEqual({ n: 0 });
		} finally {
			raw.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

/** A migrations folder holding only the first `count` migrations. */
function foldersThrough(dir: string, name: string, count: number): string {
	const folder = join(dir, name);
	mkdirSync(join(folder, 'meta'), { recursive: true });
	const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'));
	const entries = journal.entries.slice(0, count);
	writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
	for (const e of entries)
		copyFileSync(join(MIGRATIONS, `${e.tag}.sql`), join(folder, `${e.tag}.sql`));
	return folder;
}

it('keeps Stage 5a rows through the Stage 5b migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'a', 7) });
		sqlite
			.prepare(
				`insert into items (id, name, name_key, kind, dimension, display_unit, on_hand_base, avg_cost_cents_per_base, created_at)
				 values ('i1', 'Flour', 'flour', 'ingredient', 'mass', 'g', 5, 1, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into products (id, name, name_key, price_cents, created_at)
				 values ('p1', 'Cookie', 'cookie', 300, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into recipes (id, name, name_key, yield_count, created_at, updated_at)
				 values ('r1', 'Cookies', 'cookies', 12, 1, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into stock_movements (id, item_id, type, qty_base, occurred_at, created_at)
				 values ('m1', 'i1', 'opening', 5, 1, 1)`
			)
			.run();
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'b', 9) });
		try {
			expect(
				sqlite.prepare('select fresh_qty, frozen_qty, avg_cost_cents from products').get()
			).toEqual({ fresh_qty: 0, frozen_qty: 0, avg_cost_cents: 0 });
			expect(
				sqlite.prepare('select prep_kit_line_id, batch_line_id from stock_movements').get()
			).toEqual({ prep_kit_line_id: null, batch_line_id: null });
			expect(sqlite.prepare('select name from recipes').get()).toEqual({ name: 'Cookies' });
			for (const t of [
				'prep_kits',
				'prep_kit_lines',
				'batches',
				'batch_lines',
				'product_movements',
				'write_offs'
			])
				expect(sqlite.prepare(`select count(*) as n from ${t}`).get()).toEqual({ n: 0 });
		} finally {
			sqlite.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('clears kitchen rows and keeps items through the Stage 5c migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		sqlite.pragma('foreign_keys = ON');
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'old', 10) });
		const run = (sql: string, ...args: unknown[]) => sqlite.prepare(sql).run(...args);
		run(
			`insert into items (id, name, name_key, kind, dimension, display_unit, on_hand_base, avg_cost_cents_per_base, created_at)
			 values ('i1', 'Flour', 'flour', 'ingredient', 'mass', 'g', 7, 1, 1),
			        ('i2', 'Sugar', 'sugar', 'ingredient', 'mass', 'g', 9, 1, 1)`
		);
		run(
			`insert into stock_movements (id, item_id, type, qty_base, unit_cost_cents, occurred_at, created_at)
			 values ('m1', 'i1', 'purchase', 10, 1, 1, 1),
			        ('m2', 'i1', 'prep', -3, 1, 2, 2),
			        ('m3', 'i1', 'batch', -2, 1, 3, 3),
			        ('m4', 'i2', 'opening', 20, 1, 1, 1),
			        ('m5', 'i2', 'adjustment', -5, null, 2, 2),
			        ('m6', 'i2', 'kit_return', 4, 1, 3, 3)`
		);
		run(`update stock_movements set counted_base = 15 where id = 'm5'`);
		run(
			`insert into products (id, name, name_key, price_cents, fresh_qty, frozen_qty, avg_cost_cents, created_at)
			 values ('p1', 'Cookie', 'cookie', 300, 6, 2, 40, 1)`
		);
		run(
			`insert into recipes (id, name, name_key, yield_count, product_id, created_at, updated_at)
			 values ('r1', 'Cookies', 'cookies', 12, 'p1', 1, 1)`
		);
		run(
			`insert into recipe_lines (id, recipe_id, position, kind, item_id, qty, unit)
			 values ('l1', 'r1', 0, 'ingredient', 'i1', 100, 'g')`
		);
		run(
			`insert into prep_kits (id, recipe_id, recipe_name, batches, combined, cost_cents, cost_incomplete, occurred_at, created_at)
			 values ('k1', 'r1', 'Cookies', 1, 0, 5, 0, 2, 2)`
		);
		run(
			`insert into batches (id, recipe_id, recipe_name, product_id, batches, expected_yield, made_count, frozen_count, cost_cents, cost_incomplete, occurred_at, created_at)
			 values ('b1', 'r1', 'Cookies', 'p1', 1, 12, 12, 0, 5, 0, 3, 3)`
		);
		run(
			`insert into product_movements (id, product_id, type, fresh_delta, frozen_delta, batch_id, occurred_at, created_at)
			 values ('pm1', 'p1', 'batch', 12, 0, 'b1', 3, 3)`
		);
		sqlite.close();

		const db = openDb(file);
		const raw = (db as unknown as { $client: Database.Database }).$client;
		try {
			expect(raw.prepare('select name from items order by id').all()).toEqual([
				{ name: 'Flour' },
				{ name: 'Sugar' }
			]);
			expect(raw.prepare('select id, type from stock_movements order by id').all()).toEqual([
				{ id: 'm1', type: 'purchase' },
				{ id: 'm4', type: 'opening' },
				{ id: 'm5', type: 'adjustment' }
			]);
			// On hand is re-derived from the surviving rows (a count is absolute).
			expect(raw.prepare('select id, on_hand_base from items order by id').all()).toEqual([
				{ id: 'i1', on_hand_base: 10 },
				{ id: 'i2', on_hand_base: 15 }
			]);
			expect(
				raw.prepare('select fresh_qty, frozen_qty, avg_cost_cents from products').get()
			).toEqual({ fresh_qty: 0, frozen_qty: 0, avg_cost_cents: 0 });
			expect(raw.prepare('select name from products').get()).toEqual({ name: 'Cookie' });
			for (const t of [
				'recipes',
				'recipe_lines',
				'recipe_containers',
				'product_movements',
				'write_offs',
				'recipe_stages',
				'lots',
				'make_sessions',
				'packs'
			])
				expect(raw.prepare(`select count(*) as n from ${t}`).get()).toEqual({ n: 0 });
			const tables = (
				raw.prepare("select name from sqlite_master where type = 'table'").all() as {
					name: string;
				}[]
			).map((t) => t.name);
			for (const gone of ['prep_kits', 'prep_kit_lines', 'batches', 'batch_lines'])
				expect(tables).not.toContain(gone);
			expect(raw.prepare('pragma foreign_key_check').all()).toEqual([]);
		} finally {
			raw.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('keeps Stage 5c rows through the Stage 6 migration and seeds payment types', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		sqlite.pragma('foreign_keys = ON');
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'old', 11) });
		sqlite
			.prepare(
				`insert into products (id, name, name_key, price_cents, created_at)
				 values ('p1', 'Cookie', 'cookie', 300, 1)`
			)
			.run();
		sqlite
			.prepare(
				`insert into recipes (id, name, name_key, yield_count, created_at, updated_at)
				 values ('r1', 'Cookies', 'cookies', 12, 1, 1)`
			)
			.run();
		migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS });
		try {
			expect(sqlite.prepare('select name, needs_count_at from products').get()).toEqual({
				name: 'Cookie',
				needs_count_at: null
			});
			expect(sqlite.prepare('select name from recipes').get()).toEqual({ name: 'Cookies' });
			expect(
				sqlite.prepare('select label, is_cash from payment_types order by position').all()
			).toEqual([
				{ label: 'Cash', is_cash: 1 },
				{ label: 'Card', is_cash: 0 },
				{ label: 'Venmo', is_cash: 0 },
				{ label: 'Other', is_cash: 0 }
			]);
			expect(sqlite.prepare('pragma foreign_key_check').all()).toEqual([]);
		} finally {
			sqlite.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('adds the orders tables and keeps lots and make sessions through the Stage 8 migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		sqlite.pragma('foreign_keys = ON');
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'old', 13) });
		const run = (sql: string) => sqlite.prepare(sql).run();
		run(
			`insert into recipes (id, name, name_key, yield_count, created_at, updated_at)
			 values ('r1', 'Cookies', 'cookies', 12, 1, 1)`
		);
		run(
			`insert into items (id, name, name_key, kind, dimension, display_unit, created_at)
			 values ('i1', 'Cookies', 'cookies', 'made', 'batch', 'batch', 1)`
		);
		run(
			`insert into make_sessions (id, recipe_id, recipe_name, batches, cost_cents, cost_incomplete, occurred_at, created_at)
			 values ('s1', 'r1', 'Cookies', 1, 0, 0, 1, 1)`
		);
		run(
			`insert into lots (id, item_id, session_id, item_name, location, made_base, remaining_base, base_per_batch, unit_label, occurred_at, created_at)
			 values ('l1', 'i1', 's1', 'Cookies', 'pantry', 1, 1, 1, 'batch', 1, 1)`
		);
		run(
			`insert into lot_moves (id, lot_id, from_location, to_location, occurred_at, created_at)
			 values ('m1', 'l1', 'pantry', 'fridge', 1, 1)`
		);
		try {
			migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS });
			const cols = (t: string) =>
				(sqlite.prepare(`pragma table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
			expect(cols('customers')).toEqual(
				expect.arrayContaining(['name_key', 'phone', 'email', 'notes', 'last_order_at'])
			);
			expect(cols('orders')).toEqual(
				expect.arrayContaining([
					'number',
					'customer_id',
					'customer_name',
					'due_date',
					'due_time',
					'fulfilment',
					'status',
					'status_auto',
					'tax_rate_override_bps',
					'cost_incomplete',
					'picked_up_at',
					'cancelled_at'
				])
			);
			expect(cols('order_lines')).toEqual(
				expect.arrayContaining(['order_id', 'recipe_id', 'charged_cents', 'unit_cost_cents'])
			);
			expect(cols('order_batches')).toEqual(['order_id', 'recipe_id', 'batches']);
			expect(cols('order_payments')).toEqual(
				expect.arrayContaining(['kind', 'amount_cents', 'payment_label', 'paid_on', 'void_reason'])
			);
			expect(cols('expenses')).toEqual(expect.arrayContaining(['event_id', 'order_id']));
			expect(cols('product_movements')).toContain('order_line_id');
			expect(sqlite.prepare('select id, order_id from lots').get()).toEqual({
				id: 'l1',
				order_id: null
			});
			expect(sqlite.prepare('select id, order_id from make_sessions').get()).toEqual({
				id: 's1',
				order_id: null
			});
			expect(sqlite.prepare('select count(*) as n from lot_moves').get()).toEqual({ n: 1 });
			expect(sqlite.prepare('pragma foreign_key_check').all()).toEqual([]);
		} finally {
			sqlite.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('turns Owner and Helper roles into areas', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cottage-migrate-'));
	try {
		const file = join(dir, 'app.db');
		const sqlite = new Database(file);
		migrate(drizzle(sqlite), { migrationsFolder: foldersThrough(dir, 'old', 19) });
		const run = (sql: string) => sqlite.prepare(sql).run();
		run(
			`insert into users (id, username, display_name, role, password_hash, created_at)
			 values ('u1', 'quinn', 'Quinn', 'owner', 'x', 1)`
		);
		run(
			`insert into users (id, username, display_name, role, password_hash, created_at)
			 values ('u2', 'sam', 'Sam', 'helper', 'x', 2)`
		);
		run(
			`insert into users (id, username, display_name, role, password_hash, created_at, disabled_at)
			 values ('u3', 'old', 'Old', 'owner', 'x', 3, 4)`
		);
		try {
			migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS });
			const row = (id: string) =>
				sqlite.prepare('select areas, disabled_at from users where id = ?').get(id) as {
					areas: string;
					disabled_at: number | null;
				};
			const all = ['selling', 'orders', 'kitchen', 'inventory', 'money', 'admin'];
			expect(JSON.parse(row('u1').areas)).toEqual(all);
			expect(JSON.parse(row('u2').areas)).toEqual(['selling']);
			expect(JSON.parse(row('u3').areas)).toEqual(all);
			expect(row('u3').disabled_at).toBe(4);
			const cols = (sqlite.prepare('pragma table_info(users)').all() as { name: string }[]).map(
				(c) => c.name
			);
			expect(cols).toContain('areas');
			expect(cols).not.toContain('role');
		} finally {
			sqlite.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
