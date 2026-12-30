import {
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';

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
	taxMode: text('tax_mode', { enum: ['off', 'added', 'included'] })
		.notNull()
		.default('off'),
	taxRateBps: integer('tax_rate_bps').notNull().default(0),
	updatedAt: integer('updated_at').notNull()
});

export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	username: text('username').notNull().unique(),
	displayName: text('display_name').notNull(),
	/** JSON text: the user's areas (see src/lib/areas.ts). */
	areas: text('areas').notNull().default('[]'),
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
	bakingSeenAt: integer('baking_seen_at'),
	sellingAt: integer('selling_at')
});

export const items = sqliteTable('items', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	kind: text('kind', { enum: ['ingredient', 'packaging', 'supply', 'made'] }).notNull(),
	category: text('category'),
	dimension: text('dimension', { enum: ['mass', 'volume', 'count', 'batch'] }).notNull(),
	displayUnit: text('display_unit').notNull(),
	gramsPerMl: real('grams_per_ml'),
	gramsPerEach: real('grams_per_each'),
	basePerBatch: real('base_per_batch'),
	countLabel: text('count_label'),
	minimumBase: real('minimum_base'),
	costWindow: integer('cost_window'),
	onHandBase: real('on_hand_base').notNull().default(0),
	avgCostCentsPerBase: real('avg_cost_cents_per_base').notNull().default(0),
	/** Set when the measure changed without a conversion: stock needs counting again since then. */
	needsCountAt: integer('needs_count_at'),
	/** Counts as $0 in every cost; purchases are still recorded. */
	noCost: integer('no_cost', { mode: 'boolean' }).notNull().default(false),
	/** Left off counts, low stock, shopping and inventory value; movements are still written. */
	untracked: integer('untracked', { mode: 'boolean' }).notNull().default(false),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

/** Each change to how an item is measured. A null factor means its amounts weren't converted. */
export const itemMeasureChanges = sqliteTable(
	'item_measure_changes',
	{
		id: text('id').primaryKey(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		at: integer('at').notNull(),
		fromDimension: text('from_dimension', { enum: ['mass', 'volume', 'count', 'batch'] }).notNull(),
		fromDisplayUnit: text('from_display_unit').notNull(),
		toDimension: text('to_dimension', { enum: ['mass', 'volume', 'count', 'batch'] }).notNull(),
		factor: real('factor'),
		createdBy: text('created_by')
	},
	(t) => [index('item_measure_changes_item_at').on(t.itemId, t.at)]
);

/**
 * A part of an ingredient that recipes use on its own (Egg yolk from Egg). It has no stock or cost:
 * using it takes its parent. `yieldBase` is how much of it, in its base unit, one base unit of the
 * parent gives.
 */
export const itemVariants = sqliteTable(
	'item_variants',
	{
		id: text('id').primaryKey(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull().unique(),
		dimension: text('dimension', { enum: ['mass', 'volume', 'count'] }).notNull(),
		unit: text('unit').notNull(),
		countLabel: text('count_label'),
		yieldBase: real('yield_base').notNull(),
		/** Set when the parent's measure changed without a conversion. */
		needsYield: integer('needs_yield', { mode: 'boolean' }).notNull().default(false),
		createdAt: integer('created_at').notNull(),
		archivedAt: integer('archived_at')
	},
	(t) => [index('item_variants_item').on(t.itemId)]
);

export const packages = sqliteTable('packages', {
	id: text('id').primaryKey(),
	itemId: text('item_id')
		.notNull()
		.references(() => items.id),
	label: text('label').notNull(),
	sizeBase: real('size_base').notNull(),
	/** Set when the item's measure changed without a conversion: the size must be entered again. */
	needsSize: integer('needs_size', { mode: 'boolean' }).notNull().default(false),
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
		type: text('type', {
			enum: [
				'opening',
				'adjustment',
				'cost_override',
				'purchase',
				'make',
				'lot_in',
				'lot_use',
				'lot_adjust',
				'lot_out',
				'kit_return',
				'pack',
				'take_out',
				'came_back',
				'lot_return'
			]
		}).notNull(),
		qtyBase: real('qty_base').notNull(),
		unitCostCents: real('unit_cost_cents'),
		/** Set on count adjustments: on hand becomes this amount at occurredAt. */
		countedBase: real('counted_base'),
		/** Set on a lot's count: what was left of it. Its quantity follows from it and the lot's rows before. */
		lotCountedBase: real('lot_counted_base'),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		note: text('note'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason'),
		expenseLineId: text('expense_line_id'),
		makeLineId: text('make_line_id'),
		packLineId: text('pack_line_id'),
		lotId: text('lot_id'),
		/** Set on the lot_use rows a picked-up custom order line wrote. */
		orderLineId: text('order_line_id'),
		/** Set on the rows an event's supply line took out and brought back. */
		eventSupplyId: text('event_supply_id'),
		/** Set on the rows an order's free extra took out at pickup. */
		orderExtraId: text('order_extra_id')
	},
	(t) => [
		index('stock_movements_item_occurred').on(t.itemId, t.occurredAt),
		index('stock_movements_expense_line').on(t.expenseLineId),
		index('stock_movements_make_line').on(t.makeLineId),
		index('stock_movements_pack_line').on(t.packLineId),
		index('stock_movements_lot').on(t.lotId),
		index('stock_movements_event_supply').on(t.eventSupplyId),
		index('stock_movements_order_extra').on(t.orderExtraId)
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
		voidReason: text('void_reason'),
		eventId: text('event_id').references(() => events.id),
		orderId: text('order_id').references(() => orders.id)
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
		kind: text('kind', { enum: ['stock', 'other', 'resale'] }).notNull(),
		categoryId: text('category_id')
			.notNull()
			.references(() => expenseCategories.id),
		description: text('description'),
		itemId: text('item_id'),
		productId: text('product_id'),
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
	freshQty: integer('fresh_qty').notNull().default(0),
	frozenQty: integer('frozen_qty').notNull().default(0),
	avgCostCents: real('avg_cost_cents').notNull().default(0),
	needsCountAt: integer('needs_count_at'),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const recipeCategories = sqliteTable('recipe_categories', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	sortOrder: integer('sort_order').notNull(),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const recipes = sqliteTable('recipes', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	yieldCount: integer('yield_count').notNull(),
	notes: text('notes').notNull().default(''),
	photo: text('photo'),
	categoryId: text('category_id').references(() => recipeCategories.id),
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
		stageId: text('stage_id')
			.notNull()
			.references(() => recipeStages.id),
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
		stageId: text('stage_id')
			.notNull()
			.references(() => recipeStages.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['ingredient', 'extra'] }).notNull(),
		itemId: text('item_id').references(() => items.id),
		/** Set when the line uses a variant of the item: qty and unit are then the variant's. */
		variantId: text('variant_id').references(() => itemVariants.id),
		qty: real('qty'),
		unit: text('unit'),
		containerId: text('container_id').references(() => recipeContainers.id),
		per: text('per', { enum: ['batch', 'item'] }),
		description: text('description'),
		costCents: integer('cost_cents')
	},
	(t) => [index('recipe_lines_recipe').on(t.recipeId)]
);

export const recipeStages = sqliteTable(
	'recipe_stages',
	{
		id: text('id').primaryKey(),
		recipeId: text('recipe_id')
			.notNull()
			.references(() => recipes.id),
		position: integer('position').notNull(),
		name: text('name').notNull(),
		stores: integer('stores', { mode: 'boolean' }).notNull().default(false),
		kit: integer('kit', { mode: 'boolean' }).notNull().default(false),
		/** The unit a storing stage counts in; kept while it doesn't store, so the choice returns. */
		unitKind: text('unit_kind', { enum: ['batch', 'count', 'mass', 'volume'] }),
		countLabel: text('count_label'),
		/** Base units per batch, for mass and volume stages. */
		amountPerBatch: real('amount_per_batch'),
		outputItemId: text('output_item_id')
			.unique()
			.references(() => items.id)
	},
	(t) => [index('recipe_stages_recipe').on(t.recipeId)]
);

export const recipeSteps = sqliteTable(
	'recipe_steps',
	{
		id: text('id').primaryKey(),
		recipeId: text('recipe_id')
			.notNull()
			.references(() => recipes.id),
		stageId: text('stage_id')
			.notNull()
			.references(() => recipeStages.id),
		position: integer('position').notNull(),
		text: text('text').notNull()
	},
	(t) => [index('recipe_steps_recipe').on(t.recipeId)]
);

export const lots = sqliteTable(
	'lots',
	{
		id: text('id').primaryKey(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		sessionId: text('session_id').references(() => makeSessions.id),
		itemName: text('item_name').notNull(),
		location: text('location', { enum: ['pantry', 'fridge', 'freezer'] }).notNull(),
		madeBase: real('made_base').notNull(),
		remainingBase: real('remaining_base').notNull(),
		basePerBatch: real('base_per_batch').notNull(),
		unitLabel: text('unit_label').notNull(),
		unitCostCents: real('unit_cost_cents'),
		kit: integer('kit', { mode: 'boolean' }).notNull().default(false),
		status: text('status', { enum: ['open', 'closed', 'returned', 'written_off'] })
			.notNull()
			.default('open'),
		occurredAt: integer('occurred_at').notNull(),
		closedAt: integer('closed_at'),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason'),
		orderId: text('order_id').references(() => orders.id)
	},
	(t) => [index('lots_item_status').on(t.itemId, t.status)]
);

export const lotMoves = sqliteTable('lot_moves', {
	id: text('id').primaryKey(),
	lotId: text('lot_id')
		.notNull()
		.references(() => lots.id),
	fromLocation: text('from_location', { enum: ['pantry', 'fridge', 'freezer'] }).notNull(),
	toLocation: text('to_location', { enum: ['pantry', 'fridge', 'freezer'] }).notNull(),
	occurredAt: integer('occurred_at').notNull(),
	createdAt: integer('created_at').notNull(),
	createdBy: text('created_by'),
	voidedAt: integer('voided_at')
});

export const makeSessions = sqliteTable('make_sessions', {
	id: text('id').primaryKey(),
	recipeId: text('recipe_id')
		.notNull()
		.references(() => recipes.id),
	recipeName: text('recipe_name').notNull(),
	parentSessionId: text('parent_session_id'),
	batches: real('batches').notNull(),
	/** Null means the session started from scratch. */
	startStageId: text('start_stage_id'),
	stopStageId: text('stop_stage_id'),
	stopStageName: text('stop_stage_name'),
	costCents: real('cost_cents').notNull(),
	costIncomplete: integer('cost_incomplete', { mode: 'boolean' }).notNull(),
	occurredAt: integer('occurred_at').notNull(),
	createdAt: integer('created_at').notNull(),
	createdBy: text('created_by'),
	voidedAt: integer('voided_at'),
	voidReason: text('void_reason'),
	orderId: text('order_id').references(() => orders.id)
});

export const makeSessionLines = sqliteTable(
	'make_session_lines',
	{
		id: text('id').primaryKey(),
		sessionId: text('session_id')
			.notNull()
			.references(() => makeSessions.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['ingredient', 'extra', 'lot'] }).notNull(),
		stageId: text('stage_id'),
		stageName: text('stage_name'),
		containerNumber: integer('container_number'),
		containerName: text('container_name'),
		itemId: text('item_id').references(() => items.id),
		itemName: text('item_name'),
		/** A variant line: qty and unit are the variant's; qtyBase is the parent taken. */
		variantId: text('variant_id'),
		variantName: text('variant_name'),
		lotId: text('lot_id'),
		description: text('description'),
		qty: real('qty'),
		unit: text('unit'),
		/** Null when the unit can't be converted yet. */
		qtyBase: real('qty_base'),
		unitCostCents: real('unit_cost_cents'),
		costCents: real('cost_cents')
	},
	(t) => [index('make_session_lines_session').on(t.sessionId)]
);

export const productLines = sqliteTable(
	'product_lines',
	{
		id: text('id').primaryKey(),
		productId: text('product_id')
			.notNull()
			.references(() => products.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['content', 'packaging'] }).notNull(),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		qty: real('qty').notNull(),
		unit: text('unit').notNull()
	},
	(t) => [index('product_lines_product').on(t.productId)]
);

export const packs = sqliteTable(
	'packs',
	{
		id: text('id').primaryKey(),
		productId: text('product_id')
			.notNull()
			.references(() => products.id),
		productName: text('product_name').notNull(),
		packs: integer('packs').notNull(),
		location: text('location', { enum: ['fresh', 'frozen'] }).notNull(),
		costCents: real('cost_cents').notNull(),
		perPackCents: real('per_pack_cents'),
		costIncomplete: integer('cost_incomplete', { mode: 'boolean' }).notNull(),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [index('packs_product_occurred').on(t.productId, t.occurredAt)]
);

export const packLines = sqliteTable(
	'pack_lines',
	{
		id: text('id').primaryKey(),
		packId: text('pack_id')
			.notNull()
			.references(() => packs.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['content', 'packaging'] }).notNull(),
		itemId: text('item_id').references(() => items.id),
		itemName: text('item_name').notNull(),
		lotId: text('lot_id'),
		qty: real('qty').notNull(),
		unit: text('unit').notNull(),
		qtyBase: real('qty_base'),
		unitCostCents: real('unit_cost_cents'),
		costCents: real('cost_cents')
	},
	(t) => [index('pack_lines_pack').on(t.packId)]
);
export const productMovements = sqliteTable(
	'product_movements',
	{
		id: text('id').primaryKey(),
		productId: text('product_id')
			.notNull()
			.references(() => products.id),
		type: text('type', {
			enum: ['opening', 'pack', 'freeze', 'thaw', 'sale', 'write_off', 'purchase', 'count', 'order']
		}).notNull(),
		freshDelta: integer('fresh_delta').notNull(),
		frozenDelta: integer('frozen_delta').notNull(),
		/** Set on a count: what was on the shelf. Its deltas follow from it and the rows before it. */
		countedFresh: integer('counted_fresh'),
		countedFrozen: integer('counted_frozen'),
		unitCostCents: real('unit_cost_cents'),
		packId: text('pack_id').references(() => packs.id),
		saleLineId: text('sale_line_id'),
		orderLineId: text('order_line_id'),
		writeOffId: text('write_off_id'),
		expenseLineId: text('expense_line_id'),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		note: text('note'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [
		index('product_movements_product_occurred').on(t.productId, t.occurredAt),
		index('product_movements_sale_line').on(t.saleLineId),
		index('product_movements_write_off').on(t.writeOffId),
		index('product_movements_expense_line').on(t.expenseLineId)
	]
);

export const writeOffs = sqliteTable('write_offs', {
	id: text('id').primaryKey(),
	/** 'donated' can be added later. */
	kind: text('kind', { enum: ['tossed', 'given_away'] }).notNull(),
	subject: text('subject', { enum: ['lot', 'product'] }).notNull(),
	lotId: text('lot_id').references(() => lots.id),
	productId: text('product_id').references(() => products.id),
	qty: real('qty').notNull(),
	costCents: real('cost_cents').notNull(),
	retailCents: integer('retail_cents'),
	eventId: text('event_id'),
	reason: text('reason').notNull(),
	occurredAt: integer('occurred_at').notNull(),
	createdAt: integer('created_at').notNull(),
	createdBy: text('created_by'),
	voidedAt: integer('voided_at'),
	voidReason: text('void_reason')
});

export const paymentTypes = sqliteTable('payment_types', {
	id: text('id').primaryKey(),
	label: text('label').notNull(),
	position: integer('position').notNull(),
	isCash: integer('is_cash', { mode: 'boolean' }).notNull().default(false),
	archivedAt: integer('archived_at')
});

export const savedDiscounts = sqliteTable('saved_discounts', {
	id: text('id').primaryKey(),
	label: text('label').notNull(),
	kind: text('kind', { enum: ['percent', 'amount'] }).notNull(),
	/** Basis points for percent, cents for amount. */
	value: integer('value').notNull(),
	position: integer('position').notNull(),
	archivedAt: integer('archived_at')
});

export const events = sqliteTable('events', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	/** YYYY-MM-DD in the business time zone. */
	date: text('date').notNull(),
	/** HH:MM */
	startTime: text('start_time'),
	endTime: text('end_time'),
	location: text('location'),
	boothFeeCents: integer('booth_fee_cents'),
	/** Overrides the business tax rate for sales at this event. */
	taxRateBps: integer('tax_rate_bps'),
	notes: text('notes'),
	createdAt: integer('created_at').notNull(),
	archivedAt: integer('archived_at')
});

export const eventMenuLines = sqliteTable(
	'event_menu_lines',
	{
		id: text('id').primaryKey(),
		eventId: text('event_id')
			.notNull()
			.references(() => events.id),
		productId: text('product_id')
			.notNull()
			.references(() => products.id),
		position: integer('position').notNull(),
		qty: integer('qty').notNull()
	},
	(t) => [uniqueIndex('event_menu_lines_event_product').on(t.eventId, t.productId)]
);

/** What an event takes along that isn't sold: toppings, napkins, sample cups. */
export const eventSupplies = sqliteTable(
	'event_supplies',
	{
		id: text('id').primaryKey(),
		eventId: text('event_id')
			.notNull()
			.references(() => events.id),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		position: integer('position').notNull(),
		containers: integer('containers').notNull(),
		/** What one container holds, as entered. */
		qtyEach: real('qty_each').notNull(),
		unit: text('unit').notNull(),
		qtyEachBase: real('qty_each_base').notNull(),
		/** When it came out of stock; null while only planned. */
		takenAt: integer('taken_at'),
		/** JSON array of quarters (0 to 4) that came back, one per container; null until recorded. */
		cameBack: text('came_back'),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by')
	},
	(t) => [index('event_supplies_event').on(t.eventId)]
);

export const sales = sqliteTable(
	'sales',
	{
		/** Client-generated uuid. */
		id: text('id').primaryKey(),
		occurredAt: integer('occurred_at').notNull(),
		eventId: text('event_id').references(() => events.id),
		paymentTypeId: text('payment_type_id').references(() => paymentTypes.id),
		/** Snapshot of the payment type label. */
		paymentLabel: text('payment_label').notNull(),
		/** Sum of list totals. */
		subtotalCents: integer('subtotal_cents').notNull(),
		discountCents: integer('discount_cents').notNull().default(0),
		saleDiscountKind: text('sale_discount_kind', { enum: ['percent', 'amount'] }),
		saleDiscountValue: integer('sale_discount_value'),
		taxMode: text('tax_mode', { enum: ['off', 'added', 'included'] }).notNull(),
		taxRateBps: integer('tax_rate_bps').notNull(),
		taxCents: integer('tax_cents').notNull(),
		/** What the customer paid. */
		totalCents: integer('total_cents').notNull(),
		cashReceivedCents: integer('cash_received_cents'),
		costCents: real('cost_cents').notNull(),
		costIncomplete: integer('cost_incomplete', { mode: 'boolean' }).notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [index('sales_occurred_at').on(t.occurredAt), index('sales_event').on(t.eventId)]
);

export const saleLines = sqliteTable(
	'sale_lines',
	{
		id: text('id').primaryKey(),
		saleId: text('sale_id')
			.notNull()
			.references(() => sales.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['product', 'other'] }).notNull(),
		productId: text('product_id').references(() => products.id),
		description: text('description').notNull(),
		qty: integer('qty').notNull(),
		/** Each. */
		listPriceCents: integer('list_price_cents').notNull(),
		lineDiscountKind: text('line_discount_kind', { enum: ['percent', 'amount'] }),
		lineDiscountValue: integer('line_discount_value'),
		/** Line discount plus this line's share of the sale discount. */
		discountCents: integer('discount_cents').notNull().default(0),
		/** After discounts, before added tax. */
		chargedCents: integer('charged_cents').notNull(),
		taxable: integer('taxable', { mode: 'boolean' }).notNull(),
		taxCents: integer('tax_cents').notNull().default(0),
		unitCostCents: real('unit_cost_cents'),
		costCents: real('cost_cents').notNull().default(0)
	},
	(t) => [index('sale_lines_sale').on(t.saleId)]
);

/** Idempotency ledger for multi-row saves made from a device: the same id never applies twice. */
export const clientSubmissions = sqliteTable('client_submissions', {
	id: text('id').primaryKey(),
	kind: text('kind', { enum: ['leftovers', 'till'] }).notNull(),
	/** The JSON result returned to the device, replayed on a repeat. */
	result: text('result').notNull(),
	createdAt: integer('created_at').notNull()
});

/**
 * One cash box: an event's, or a business day's when selling with no event. Only what people typed
 * is kept; cash sales, expected and over/short are worked out from the sales each time.
 */
export const tills = sqliteTable('tills', {
	id: text('id').primaryKey(),
	/** `event:<id>` or `day:<YYYY-MM-DD>`. */
	key: text('key').notNull().unique(),
	eventId: text('event_id').references(() => events.id),
	/** YYYY-MM-DD in the business time zone; null for an event's till. */
	day: text('day'),
	startCents: integer('start_cents'),
	/** When the starting cash was entered: a later entry wins, an earlier one is ignored. */
	startSetAt: integer('start_set_at'),
	countedCents: integer('counted_cents'),
	countedSetAt: integer('counted_set_at'),
	updatedAt: integer('updated_at').notNull(),
	updatedBy: text('updated_by')
});

export const customers = sqliteTable('customers', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	/** Lowercased and trimmed name. */
	nameKey: text('name_key').notNull().unique(),
	phone: text('phone'),
	email: text('email'),
	notes: text('notes'),
	createdAt: integer('created_at').notNull(),
	lastOrderAt: integer('last_order_at')
});

export const orders = sqliteTable(
	'orders',
	{
		id: text('id').primaryKey(),
		number: integer('number').notNull().unique(),
		customerId: text('customer_id')
			.notNull()
			.references(() => customers.id),
		/** Snapshot of the customer name. */
		customerName: text('customer_name').notNull(),
		/** YYYY-MM-DD in the business time zone. */
		dueDate: text('due_date').notNull(),
		/** HH:MM */
		dueTime: text('due_time'),
		fulfilment: text('fulfilment', { enum: ['pickup', 'delivery'] })
			.notNull()
			.default('pickup'),
		dueNote: text('due_note'),
		notes: text('notes'),
		status: text('status', {
			enum: ['new', 'confirmed', 'prepping', 'ready', 'picked_up', 'cancelled']
		})
			.notNull()
			.default('new'),
		/** True when the last status change was automatic. */
		statusAuto: integer('status_auto', { mode: 'boolean' }).notNull().default(false),
		discountKind: text('discount_kind', { enum: ['percent', 'amount'] }),
		discountValue: integer('discount_value'),
		taxMode: text('tax_mode', { enum: ['off', 'added', 'included'] }).notNull(),
		taxRateBps: integer('tax_rate_bps').notNull(),
		/** Null means the Settings rate. */
		taxRateOverrideBps: integer('tax_rate_override_bps'),
		subtotalCents: integer('subtotal_cents').notNull(),
		discountCents: integer('discount_cents').notNull().default(0),
		taxCents: integer('tax_cents').notNull().default(0),
		totalCents: integer('total_cents').notNull(),
		costCents: real('cost_cents').notNull().default(0),
		costIncomplete: integer('cost_incomplete', { mode: 'boolean' }).notNull().default(false),
		pickedUpAt: integer('picked_up_at'),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		cancelledAt: integer('cancelled_at')
	},
	(t) => [index('orders_due').on(t.dueDate), index('orders_customer').on(t.customerId)]
);

export const orderLines = sqliteTable(
	'order_lines',
	{
		id: text('id').primaryKey(),
		orderId: text('order_id')
			.notNull()
			.references(() => orders.id),
		position: integer('position').notNull(),
		kind: text('kind', { enum: ['product', 'custom'] }).notNull(),
		productId: text('product_id').references(() => products.id),
		/** Custom lines only. */
		recipeId: text('recipe_id').references(() => recipes.id),
		/** Each; custom lines with no recipe only. The owner's rough cost to make one. */
		roughCostCents: integer('rough_cost_cents'),
		description: text('description').notNull(),
		qty: integer('qty').notNull(),
		/** How many of qty are held from existing stock for this order. */
		setAsideQty: integer('set_aside_qty').notNull().default(0),
		/** Each. */
		listPriceCents: integer('list_price_cents').notNull(),
		lineDiscountKind: text('line_discount_kind', { enum: ['percent', 'amount'] }),
		lineDiscountValue: integer('line_discount_value'),
		/** Line discount plus this line's share of the order discount. */
		discountCents: integer('discount_cents').notNull().default(0),
		/** After discounts, before added tax. */
		chargedCents: integer('charged_cents').notNull(),
		taxable: integer('taxable', { mode: 'boolean' }).notNull(),
		taxCents: integer('tax_cents').notNull().default(0),
		unitCostCents: real('unit_cost_cents'),
		costCents: real('cost_cents').notNull().default(0)
	},
	(t) => [index('order_lines_order').on(t.orderId)]
);

/** Items given free with an order: no price, taken out of stock at pickup. */
export const orderExtras = sqliteTable(
	'order_extras',
	{
		id: text('id').primaryKey(),
		orderId: text('order_id')
			.notNull()
			.references(() => orders.id),
		itemId: text('item_id')
			.notNull()
			.references(() => items.id),
		position: integer('position').notNull(),
		qty: real('qty').notNull(),
		unit: text('unit').notNull(),
		qtyBase: real('qty_base').notNull(),
		createdAt: integer('created_at').notNull()
	},
	(t) => [index('order_extras_order').on(t.orderId)]
);

/** The owner's own batch count for a recipe on an order. */
export const orderBatches = sqliteTable(
	'order_batches',
	{
		orderId: text('order_id')
			.notNull()
			.references(() => orders.id),
		recipeId: text('recipe_id')
			.notNull()
			.references(() => recipes.id),
		batches: real('batches').notNull()
	},
	(t) => [primaryKey({ columns: [t.orderId, t.recipeId] })]
);

export const orderPayments = sqliteTable(
	'order_payments',
	{
		id: text('id').primaryKey(),
		orderId: text('order_id')
			.notNull()
			.references(() => orders.id),
		kind: text('kind', { enum: ['deposit', 'payment', 'refund'] }).notNull(),
		/** Negative for a refund. */
		amountCents: integer('amount_cents').notNull(),
		paymentTypeId: text('payment_type_id').references(() => paymentTypes.id),
		/** Snapshot of the payment type label. */
		paymentLabel: text('payment_label').notNull(),
		/** YYYY-MM-DD in the business time zone. */
		paidOn: text('paid_on').notNull(),
		occurredAt: integer('occurred_at').notNull(),
		createdAt: integer('created_at').notNull(),
		createdBy: text('created_by'),
		voidedAt: integer('voided_at'),
		voidReason: text('void_reason')
	},
	(t) => [index('order_payments_order').on(t.orderId)]
);

/**
 * Each record added, changed or removed while a device is connected, in order: what it has yet to
 * receive. Written by triggers (see lib/sync/tables), never by hand.
 */
export const changes = sqliteTable('changes', {
	n: integer('n').primaryKey({ autoIncrement: true }),
	tableName: text('table_name').notNull(),
	/** The row's key as a JSON array: `["<id>"]`. */
	rowKey: text('row_key').notNull(),
	at: integer('at').notNull()
});

/** One row: which copy of the business this is, and whether changes are being recorded. */
export const syncState = sqliteTable('sync_state', {
	id: integer('id').primaryKey(),
	/** New after a restore, so a connected device knows its place in `changes` no longer holds. */
	identity: text('identity').notNull(),
	/** The same through backups and restores: whose records these are. */
	business: text('business').notNull(),
	recording: integer('recording', { mode: 'boolean' }).notNull().default(false)
});

export const syncDevices = sqliteTable('sync_devices', {
	/** Chosen by the device, the same each time it connects. */
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id),
	label: text('label').notNull(),
	/** SHA-256 of its token; null once disconnected. */
	tokenHash: text('token_hash'),
	createdAt: integer('created_at').notNull(),
	lastSyncAt: integer('last_sync_at'),
	/** The last change it has received. */
	receivedN: integer('received_n').notNull().default(0),
	/** The newest action it has sent: when by its own clock, and when by ours. */
	lastActionAt: integer('last_action_at'),
	lastActionTime: integer('last_action_time')
});

/** What a device was told about each action it sent, so sending one again does nothing more. */
export const syncReceipts = sqliteTable('sync_receipts', {
	actionId: text('action_id').primaryKey(),
	deviceId: text('device_id').notNull(),
	/** JSON. */
	answer: text('answer').notNull(),
	at: integer('at').notNull()
});

/** A device's id for a record that is here under another. */
export const syncIdMatches = sqliteTable(
	'sync_id_matches',
	{
		deviceId: text('device_id').notNull(),
		fromId: text('from_id').notNull(),
		toId: text('to_id').notNull()
	},
	(t) => [primaryKey({ columns: [t.deviceId, t.fromId] })]
);

/** What an edited record said before each edit, for 90 days. */
export const editHistory = sqliteTable(
	'edit_history',
	{
		id: text('id').primaryKey(),
		kind: text('kind').notNull(),
		recordId: text('record_id').notNull(),
		/** JSON: the form that would save it as it was. */
		before: text('before').notNull(),
		/** The picture it had, kept in the `replaced` folder, when the edit replaced it. */
		photo: text('photo'),
		at: integer('at').notNull(),
		userId: text('user_id')
	},
	(t) => [index('edit_history_record').on(t.kind, t.recordId, t.at)]
);
