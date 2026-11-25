CREATE TABLE `expense_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`sort_order` integer NOT NULL,
	`system_kind` text,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_categories_name_key_unique` ON `expense_categories` (`name_key`);--> statement-breakpoint
CREATE TABLE `expense_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`expense_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`category_id` text NOT NULL,
	`description` text,
	`item_id` text,
	`package_id` text,
	`count` real,
	`qty_base` real,
	`price_each_cents` integer,
	`line_cents` integer NOT NULL,
	`allocated_cents` integer NOT NULL,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `expense_categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`spent_on` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`adjustment_cents` integer DEFAULT 0 NOT NULL,
	`business_cents` integer NOT NULL,
	`payee_id` text NOT NULL,
	`payment_method` text,
	`note` text,
	`receipt_file` text,
	`receipt_mime` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`payee_id`) REFERENCES `payees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `expenses_spent_on` ON `expenses` (`spent_on`);--> statement-breakpoint
CREATE TABLE `payees` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payees_name_key_unique` ON `payees` (`name_key`);--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `expense_line_id` text;
--> statement-breakpoint
INSERT INTO `expense_categories` (`id`, `name`, `name_key`, `sort_order`, `system_kind`, `created_at`) VALUES
('cat-ingredients', 'Ingredients', 'ingredients', 1, 'ingredient', (unixepoch() * 1000)),
('cat-packaging', 'Packaging', 'packaging', 2, 'packaging', (unixepoch() * 1000)),
('cat-supplies', 'Supplies', 'supplies', 3, 'supply', (unixepoch() * 1000)),
('cat-equipment', 'Equipment', 'equipment', 4, NULL, (unixepoch() * 1000)),
('cat-booth-event-fees', 'Booth & event fees', 'booth & event fees', 5, NULL, (unixepoch() * 1000)),
('cat-permits-licenses', 'Permits & licenses', 'permits & licenses', 6, NULL, (unixepoch() * 1000)),
('cat-mileage-travel', 'Mileage & travel', 'mileage & travel', 7, NULL, (unixepoch() * 1000)),
('cat-marketing', 'Marketing', 'marketing', 8, NULL, (unixepoch() * 1000)),
('cat-fees-subscriptions', 'Fees & subscriptions', 'fees & subscriptions', 9, NULL, (unixepoch() * 1000)),
('cat-other', 'Other', 'other', 10, NULL, (unixepoch() * 1000));
