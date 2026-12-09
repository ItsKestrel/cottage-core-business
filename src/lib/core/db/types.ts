import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type * as schema from './schema';

// Either a synchronous driver (better-sqlite3) or an asynchronous one; callers always await.
export type CoreDb = BaseSQLiteDatabase<'sync' | 'async', unknown, typeof schema>;

// The synchronous driver's handle, as the business logic is written today.
export type AppDb = BetterSQLite3Database<typeof schema>;
