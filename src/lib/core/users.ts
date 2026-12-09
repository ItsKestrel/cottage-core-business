import { eq } from 'drizzle-orm';
import { parseAreas, type Area } from '../areas';
import type { CoreDb } from './db/types';
import { users } from './db/schema';

export function isValidPin(p: string): boolean {
	return typeof p === 'string' && /^[0-9]{4,6}$/.test(p);
}

export type User = {
	id: string;
	username: string;
	displayName: string;
	areas: Area[];
	hasPin: boolean;
	disabled: boolean;
};

type Row = typeof users.$inferSelect;

export function toUser(r: Row): User {
	return {
		id: r.id,
		username: r.username,
		displayName: r.displayName,
		areas: parseAreas(r.areas),
		hasPin: r.pinHash !== null,
		disabled: r.disabledAt !== null
	};
}

export async function listUsers(db: CoreDb): Promise<User[]> {
	return (await db.select().from(users).orderBy(users.createdAt).all()).map(toUser);
}

export async function getUser(db: CoreDb, id: string): Promise<User | null> {
	const r = await db.select().from(users).where(eq(users.id, id)).get();
	return r ? toUser(r) : null;
}

/**
 * Every user id (disabled included) to display name, for "Made by" lines. `many` is true when
 * more than one user row exists, which is when list rows show a name.
 */
export async function creatorNames(
	db: CoreDb
): Promise<{ names: Map<string, string>; many: boolean }> {
	const rows = await db.select({ id: users.id, displayName: users.displayName }).from(users).all();
	return { names: new Map(rows.map((r) => [r.id, r.displayName])), many: rows.length > 1 };
}

/** The creator's display name, or null when there is no creator or it isn't a known user. */
export function creatorName(names: Map<string, string>, id: string | null): string | null {
	return (id && names.get(id)) || null;
}
