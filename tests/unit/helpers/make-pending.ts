import type Database from 'better-sqlite3';

// Undo the newest migration (0015 added order_lines.set_aside_qty) so it can run again.
// Update this when a newer migration lands.
export function makePending(raw: Database.Database) {
	raw.exec('ALTER TABLE order_lines DROP COLUMN set_aside_qty');
	raw.exec(
		'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT MAX(created_at) FROM __drizzle_migrations)'
	);
}
