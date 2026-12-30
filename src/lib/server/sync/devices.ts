// The devices connected to this business: each has a token, of which only the hash is kept.
import { createHash, randomBytes } from 'node:crypto';
import { desc, eq, isNotNull } from 'drizzle-orm';
import { AREAS, can } from '../../areas';
import { syncDevices, syncState, users } from '../../core/db/schema';
import type { CoreDb } from '../../core/db/types';
import { getUser, type User } from '../../core/users';
import { setRecording } from '../../sync/tables';

export type DeviceRow = typeof syncDevices.$inferSelect;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** A device holds everything, so its person must be allowed to see everything. */
export const mayConnect = (user: User): boolean =>
	!user.disabled && AREAS.every((a) => can(user.areas, a));

/** Which records these are. */
export async function syncIds(db: CoreDb): Promise<{ identity: string; business: string }> {
	const { identity, business } = (await db.select().from(syncState).get())!;
	return { identity, business };
}

/**
 * Connects a device, or connects it again: that ends its old token and keeps what it was told
 * before, so nothing it sent is done twice. Null when it's connected as someone else.
 */
export async function connectDevice(
	db: CoreDb,
	o: { id: string; userId: string; label: string; now: number }
): Promise<string | null> {
	const old = await db.select().from(syncDevices).where(eq(syncDevices.id, o.id)).get();
	if (old?.tokenHash && old.userId !== o.userId) return null;
	const token = randomBytes(32).toString('base64url');
	const row = { userId: o.userId, label: o.label, tokenHash: hashOf(token) };
	if (old) await db.update(syncDevices).set(row).where(eq(syncDevices.id, o.id)).run();
	else
		await db
			.insert(syncDevices)
			.values({ id: o.id, createdAt: o.now, ...row })
			.run();
	await setRecording(db, true);
	return token;
}

/** The device a token belongs to and its person; null when it no longer opens anything. */
export async function deviceOf(
	db: CoreDb,
	token: string
): Promise<{ device: DeviceRow; user: User } | null> {
	if (!token) return null;
	const device = await db
		.select()
		.from(syncDevices)
		.where(eq(syncDevices.tokenHash, hashOf(token)))
		.get();
	const user = device && (await getUser(db, device.userId));
	return user && mayConnect(user) ? { device, user } : null;
}

export async function disconnectDevice(db: CoreDb, id: string): Promise<void> {
	await db.update(syncDevices).set({ tokenHash: null }).where(eq(syncDevices.id, id)).run();
	const left = await db
		.select({ id: syncDevices.id })
		.from(syncDevices)
		.where(isNotNull(syncDevices.tokenHash))
		.get();
	if (!left) await setRecording(db, false);
}

export async function listDevices(db: CoreDb) {
	return await db
		.select({
			id: syncDevices.id,
			label: syncDevices.label,
			displayName: users.displayName,
			username: users.username,
			lastSyncAt: syncDevices.lastSyncAt
		})
		.from(syncDevices)
		.innerJoin(users, eq(users.id, syncDevices.userId))
		.where(isNotNull(syncDevices.tokenHash))
		.orderBy(desc(syncDevices.lastSyncAt), syncDevices.createdAt)
		.all();
}
