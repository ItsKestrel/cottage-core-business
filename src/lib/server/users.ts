import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { AREAS, NEEDS_ADMIN_ERROR, can, parseAreas, type Area } from '../areas';
import { getUser, isValidPin, toUser, type User } from '../core/users';
import {
	hashSecret,
	isValidPassword,
	isValidUsername,
	normalizeUsername,
	verifySecret
} from './auth/password';
import type { AppDb } from './db';
import { sessions, syncDevices, syncState, users } from '../core/db/schema';
import { ValidationError } from '../core/errors';
import { checkSettings, updateSettings } from '../core/settings';
import { withTransaction } from '../core/db/transaction';

function checkUserFields(
	errors: Record<string, string>,
	username: string,
	displayName: string,
	password: string
) {
	if (!isValidUsername(username))
		errors.username = 'Username must be 3 to 32 characters: letters, numbers, . _ -';
	if (displayName.trim().length < 1 || displayName.trim().length > 60)
		errors.displayName = 'Display name must be 1 to 60 characters';
	if (!isValidPassword(password)) errors.password = 'Password must be at least 8 characters';
}

const PIN_ERROR = 'PIN must be 4 to 6 digits';
const usernameTaken = (db: AppDb, username: string) =>
	!!db.select({ id: users.id }).from(users).where(eq(users.username, username)).get();

export async function createOwner(
	db: AppDb,
	input: {
		username: string;
		displayName: string;
		password: string;
		pin: string;
		businessName: string;
		currency: string;
		timezone: string;
	}
): Promise<User> {
	if (db.select({ id: users.id }).from(users).get())
		throw new ValidationError({ setup: 'Setup is already complete' });
	const errors: Record<string, string> = {};
	checkUserFields(errors, input.username, input.displayName, input.password);
	if (!isValidPin(input.pin)) errors.pin = PIN_ERROR;
	try {
		checkSettings({
			businessName: input.businessName,
			currency: input.currency,
			timezone: input.timezone
		});
	} catch (e) {
		if (!(e instanceof ValidationError)) throw e;
		Object.assign(errors, e.fields);
	}
	if (Object.keys(errors).length) throw new ValidationError(errors);

	const [passwordHash, pinHash] = await Promise.all([
		hashSecret(input.password),
		hashSecret(input.pin)
	]);
	const row = {
		id: randomUUID(),
		username: normalizeUsername(input.username),
		displayName: input.displayName.trim(),
		areas: JSON.stringify(AREAS),
		passwordHash,
		pinHash,
		createdAt: Date.now()
	};
	// better-sqlite3 transactions are synchronous: all hashing happens above.
	return await withTransaction(db, async (t) => {
		if (await t.select({ id: users.id }).from(users).get())
			throw new ValidationError({ setup: 'Setup is already complete' });
		await updateSettings(t, {
			businessName: input.businessName,
			currency: input.currency,
			timezone: input.timezone
		});
		return toUser(await t.insert(users).values(row).returning().get());
	});
}

export async function createUser(
	db: AppDb,
	input: { username: string; displayName: string; password: string; areas: Area[] }
): Promise<User> {
	const errors: Record<string, string> = {};
	checkUserFields(errors, input.username, input.displayName, input.password);
	const username = normalizeUsername(input.username);
	if (!errors.username && usernameTaken(db, username))
		errors.username = 'Username is already taken';
	const areas = parseAreas(input.areas);
	if (areas.length === 0) errors.areas = 'Tick at least one area.';
	if (Object.keys(errors).length) throw new ValidationError(errors);

	const passwordHash = await hashSecret(input.password);
	if (usernameTaken(db, username))
		throw new ValidationError({ username: 'Username is already taken' });
	const row = db
		.insert(users)
		.values({
			id: randomUUID(),
			username,
			displayName: input.displayName.trim(),
			areas: JSON.stringify(areas),
			passwordHash,
			createdAt: Date.now()
		})
		.returning()
		.get();
	return toUser(row);
}

let dummyHash: Promise<string> | undefined;

export async function authenticate(
	db: AppDb,
	username: string,
	password: string
): Promise<User | null> {
	const row = db
		.select()
		.from(users)
		.where(eq(users.username, normalizeUsername(username)))
		.get();
	// Always verify against some hash so timing doesn't reveal unknown usernames.
	dummyHash ??= hashSecret('dummy-password-for-timing');
	const ok = await verifySecret(row ? row.passwordHash : await dummyHash, password);
	if (!row || row.disabledAt !== null || !ok) return null;
	return toUser(row);
}

async function requireUser(db: AppDb, userId: string) {
	if (!(await getUser(db, userId))) throw new ValidationError({ user: 'User not found' });
}

export async function setPin(db: AppDb, userId: string, pin: string): Promise<void> {
	if (!isValidPin(pin)) throw new ValidationError({ pin: PIN_ERROR });
	await requireUser(db, userId);
	const pinHash = await hashSecret(pin);
	db.update(users).set({ pinHash }).where(eq(users.id, userId)).run();
}

/** Sets a new password and signs the user out everywhere, connected devices too, except `keepSessionId` (the caller's own). */
export async function setPassword(
	db: AppDb,
	userId: string,
	password: string,
	opts: { keepSessionId?: string } = {}
): Promise<void> {
	if (!isValidPassword(password))
		throw new ValidationError({ password: 'Password must be at least 8 characters' });
	await requireUser(db, userId);
	const passwordHash = await hashSecret(password);
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		t.update(users).set({ passwordHash }).where(eq(users.id, userId)).run();
		t.delete(sessions)
			.where(
				opts.keepSessionId
					? and(eq(sessions.userId, userId), sql`${sessions.id} <> ${opts.keepSessionId}`)
					: eq(sessions.userId, userId)
			)
			.run();
		t.update(syncDevices).set({ tokenHash: null }).where(eq(syncDevices.userId, userId)).run();
		const left = t.select().from(syncDevices).where(isNotNull(syncDevices.tokenHash)).get();
		if (!left) t.update(syncState).set({ recording: false }).run();
	});
}

export function disableUser(db: AppDb, userId: string): void {
	db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const target = t.select().from(users).where(eq(users.id, userId)).get();
		if (!target) throw new ValidationError({ user: 'User not found' });
		if (can(toUser(target).areas, 'admin') && target.disabledAt === null) {
			const others = t
				.select({ n: sql<number>`count(*)` })
				.from(users)
				.where(
					and(
						sql`${users.areas} LIKE '%"admin"%'`,
						isNull(users.disabledAt),
						sql`${users.id} <> ${userId}`
					)
				)
				.get();
			if (!others || others.n === 0)
				throw new ValidationError({ user: 'Cannot disable the last Admin' });
		}
		t.update(users).set({ disabledAt: Date.now() }).where(eq(users.id, userId)).run();
		t.delete(sessions).where(eq(sessions.userId, userId)).run();
	});
}

/** Replaces what a user can open. The last active Admin can't lose Admin. */
export function setAreas(db: AppDb, userId: string, input: Area[]): User {
	const areas = parseAreas(input);
	if (areas.length === 0) throw new ValidationError({ areas: 'Tick at least one area.' });
	return db.transaction((tx) => {
		const t = tx as unknown as AppDb;
		const target = t.select().from(users).where(eq(users.id, userId)).get();
		if (!target) throw new ValidationError({ user: 'User not found' });
		if (
			target.disabledAt === null &&
			can(toUser(target).areas, 'admin') &&
			!areas.includes('admin')
		) {
			const others = t
				.select({ n: sql<number>`count(*)` })
				.from(users)
				.where(
					and(
						sql`${users.areas} LIKE '%"admin"%'`,
						isNull(users.disabledAt),
						sql`${users.id} <> ${userId}`
					)
				)
				.get();
			if (!others || others.n === 0) throw new ValidationError({ areas: NEEDS_ADMIN_ERROR });
		}
		// Without Selling, the user's devices can't stay in Selling mode.
		if (!areas.includes('selling'))
			t.update(sessions).set({ sellingAt: null }).where(eq(sessions.userId, userId)).run();
		return toUser(
			t
				.update(users)
				.set({ areas: JSON.stringify(areas) })
				.where(eq(users.id, userId))
				.returning()
				.get()
		);
	});
}
