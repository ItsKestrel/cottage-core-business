import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
	id: integer('id').primaryKey(),
	businessName: text('business_name').notNull(),
	currency: text('currency').notNull(),
	timezone: text('timezone').notNull(),
	autoLockMinutes: integer('auto_lock_minutes').notNull().default(5),
	costWindow: integer('cost_window').notNull().default(3),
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

export const items = sqliteTable('items', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	kind: text('kind', { enum: ['ingredient', 'packaging', 'supply'] }).notNull(),
	category: text('category'),
	dimension: text('dimension', { enum: ['mass', 'volume', 'count'] }).notNull(),
	displayUnit: text('display_unit').notNull(),
	gramsPerMl: real('grams_per_ml'),
	gramsPerEach: real('grams_per_each'),
	minimumBase: real('minimum_base'),
	costWindow: integer('cost_window'),
	onHandBase: real('on_hand_base').notNull().default(0),
	avgCostCentsPerBase: real('avg_cost_cents_per_base').notNull().default(0),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const packages = sqliteTable('packages', {
	id: text('id').primaryKey(),
	itemId: text('item_id')
		.notNull()
		.references(() => items.id),
	label: text('label').notNull(),
	sizeBase: real('size_base').notNull(),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const stockMovements = sqliteTable(
	'stock_movements',
	{
		id: text('id').primaryKey(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		type: text('type', { enum: ['opening', 'adjustment', 'cost_override'] }).notNull(),
		qtyBase: real('qty_base').notNull(),
		unitCostCents: real('unit_cost_cents'),
		/** Set on count adjustments: on hand becomes this amount at occurredAt. */
		countedBase: real('counted_base'),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		note: text('note'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [index('stock_movements_item_occurred').on(t.itemId, t.occurredAt)]
);
