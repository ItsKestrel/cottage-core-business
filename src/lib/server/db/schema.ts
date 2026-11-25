import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const settings = sqliteTable('settings', {
	id: integer('id').primaryKey(),
	businessName: text('business_name').notNull(),
	currency: text('currency').notNull(),
	timezone: text('timezone').notNull(),
	autoLockMinutes: integer('auto_lock_minutes').notNull().default(5),
	costWindow: integer('cost_window').notNull().default(3),
	barcodeLookup: integer('barcode_lookup', { mode: 'boolean' }).notNull().default(false),
	marginWarningPercent: integer('margin_warning_percent').notNull().default(30),
	bakingLockMinutes: integer('baking_lock_minutes').notNull().default(60),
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
	failedPinAttempts: integer('failed_pin_attempts').notNull().default(0),
	bakingSeenAt: integer('baking_seen_at')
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

export const packageBarcodes = sqliteTable(
	'package_barcodes',
	{
		code: text('code').primaryKey(),
		packageId: text('package_id')
			.notNull()
			.references(() => packages.id),
		createdAt: integer('created_at').notNull()
	},
	(t) => [index('package_barcodes_package').on(t.packageId)]
);

export const stockMovements = sqliteTable(
	'stock_movements',
	{
		id: text('id').primaryKey(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		type: text('type', { enum: ['opening', 'adjustment', 'cost_override', 'purchase'] }).notNull(),
		qtyBase: real('qty_base').notNull(),
		unitCostCents: real('unit_cost_cents'),
		/** Set on count adjustments: on hand becomes this amount at occurredAt. */
		countedBase: real('counted_base'),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		note: text('note'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason'),
		expenseLineId: text('expense_line_id')
	},
	(t) => [
		index('stock_movements_item_occurred').on(t.itemId, t.occurredAt),
		index('stock_movements_expense_line').on(t.expenseLineId)
	]
);

export const expenseCategories = sqliteTable('expense_categories', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	sortOrder: integer('sort_order').notNull(),
	systemKind: text('system_kind', { enum: ['ingredient', 'packaging', 'supply'] }),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const payees = sqliteTable('payees', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	createdAt: integer('created_at').notNull()
});

export const expenses = sqliteTable(
	'expenses',
	{
		id: text('id').primaryKey(),
		/** YYYY-MM-DD in the business time zone. */
		spentOn: text('spent_on').notNull(),
		/** The ledger instant for this expense's purchase rows. */
		occurredAt: integer('occurred_at').notNull(),
		amountCents: integer('amount_cents').notNull(),
		adjustmentCents: integer('adjustment_cents').notNull().default(0),
		/** Cached sum of line amounts. */
		businessCents: integer('business_cents').notNull(),
		payeeId: text('payee_id')
			.notNull()
			.references(() => payees.id),
		paymentMethod: text('payment_method'),
		note: text('note'),
		receiptFile: text('receipt_file'),
		receiptMime: text('receipt_mime'),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [index('expenses_spent_on').on(t.spentOn)]
);

export const expenseLines = sqliteTable(
	'expense_lines',
	{
		id: text('id').primaryKey(),
		expenseId: text('expense_id')
			.notNull()
			.references(() => expenses.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['stock', 'other'] }).notNull(),
		categoryId: text('category_id')
			.notNull()
			.references(() => expenseCategories.id),
		description: text('description'),
		itemId: text('item_id'),
		packageId: text('package_id'),
		count: real('count'),
		qtyBase: real('qty_base'),
		priceEachCents: integer('price_each_cents'),
		/** The amount as typed: count x price each, rounded, for stock lines. */
		lineCents: integer('line_cents').notNull(),
		/** The line amount after tax and discounts. */
		allocatedCents: integer('allocated_cents').notNull()
	},
	(t) => [index('expense_lines_expense').on(t.expenseId)]
);

export const products = sqliteTable('products', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	priceCents: integer('price_cents').notNull(),
	taxable: integer('taxable', { mode: 'boolean' }).notNull().default(true),
	forSale: integer('for_sale', { mode: 'boolean' }).notNull().default(true),
	sortOrder: integer('sort_order').notNull().default(0),
	color: text('color'),
	photo: text('photo'),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const recipes = sqliteTable('recipes', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	yieldCount: integer('yield_count').notNull(),
	productId: text('product_id')
		.unique()
		.references(() => products.id),
	method: text('method').notNull().default(''),
	notes: text('notes').notNull().default(''),
	photo: text('photo'),
	createdAt: integer('created_at').notNull(),
	updatedAt: integer('updated_at').notNull(),
	archivedAt: integer('archived_at')
});

export const recipeContainers = sqliteTable(
	'recipe_containers',
	{
		id: text('id').primaryKey(),
		recipeId: text('recipe_id')
			.notNull()
			.references(() => recipes.id),
		number: integer('number').notNull(),
		name: text('name').notNull()
	},
	(t) => [index('recipe_containers_recipe').on(t.recipeId)]
);

export const recipeLines = sqliteTable(
	'recipe_lines',
	{
		id: text('id').primaryKey(),
		recipeId: text('recipe_id')
			.notNull()
			.references(() => recipes.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['ingredient', 'packaging', 'extra'] }).notNull(),
		itemId: text('item_id').references(() => items.id),
		qty: real('qty'),
		unit: text('unit'),
		containerId: text('container_id').references(() => recipeContainers.id),
		per: text('per', { enum: ['batch', 'item'] }),
		description: text('description'),
		costCents: integer('cost_cents')
	},
	(t) => [index('recipe_lines_recipe').on(t.recipeId)]
);
