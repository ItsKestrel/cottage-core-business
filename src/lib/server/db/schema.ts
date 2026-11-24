import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
	id: integer('id').primaryKey(),
	businessName: text('business_name').notNull(),
	currency: text('currency').notNull(),
	timezone: text('timezone').notNull(),
	autoLockMinutes: integer('auto_lock_minutes').notNull().default(5),
	updatedAt: integer('updated_at').notNull()
});

export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	username: text('username').notNull().unique(),
	displayName: text('display_name').notNull(),
	role: text('role', { enum: ['owner', 'helper'] }).notNull(),
	passwordHash: text('password_hash').notNull(),
	pinHash: text('pin_hash'),
	createdAt: integer('created_at').notNull(),
	disabledAt: integer('disabled_at')
});

export const sessions = sqliteTable('sessions', {
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id),
	deviceLabel: text('device_label').notNull(),
	userAgent: text('user_agent').notNull(),
	createdAt: integer('created_at').notNull(),
	lastSeenAt: integer('last_seen_at').notNull(),
	expiresAt: integer('expires_at').notNull(),
	lockedAt: integer('locked_at'),
	failedPinAttempts: integer('failed_pin_attempts').notNull().default(0)
});
