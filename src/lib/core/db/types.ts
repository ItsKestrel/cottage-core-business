import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type * as schema from '../../server/db/schema';

// Either a synchronous driver (better-sqlite3) or an asynchronous one; callers always await.
export type CoreDb = BaseSQLiteDatabase<'sync' | 'async', unknown, typeof schema>;
