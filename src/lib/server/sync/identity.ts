// What a copy of the database must not carry with it: connected devices' tokens and its identity.
import Database from 'better-sqlite3';

const hasSync = (sqlite: Database.Database) =>
	!!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sync_devices'").get();

/** Takes the tokens out of a database file, leaving no trace of them in it. */
export function removeTokens(file: string): void {
	const sqlite = new Database(file);
	try {
		if (!hasSync(sqlite)) return;
		sqlite.pragma('secure_delete = ON');
		sqlite.exec('UPDATE sync_devices SET token_hash = NULL WHERE token_hash IS NOT NULL');
	} finally {
		sqlite.close();
	}
}

/**
 * After a restore: a connected device's place in the changes no longer means anything, so every
 * device connects again. What each was told stays, so nothing it sent before is done twice.
 */
export function renewIdentity(sqlite: Database.Database): void {
	sqlite.exec(`UPDATE sync_state SET identity = lower(hex(randomblob(16))), recording = 0;
		UPDATE sync_devices SET token_hash = NULL;
		DELETE FROM changes;`);
}
