CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`date` text NOT NULL,
	`start_time` text,
	`end_time` text,
	`location` text,
	`booth_fee_cents` integer,
	`tax_rate_bps` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `payment_types` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`position` integer NOT NULL,
	`is_cash` integer DEFAULT false NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE TABLE `sale_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`sale_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`product_id` text,
	`description` text NOT NULL,
	`qty` integer NOT NULL,
	`list_price_cents` integer NOT NULL,
	`line_discount_kind` text,
	`line_discount_value` integer,
	`discount_cents` integer DEFAULT 0 NOT NULL,
	`charged_cents` integer NOT NULL,
	`taxable` integer NOT NULL,
	`tax_cents` integer DEFAULT 0 NOT NULL,
	`unit_cost_cents` real,
	`cost_cents` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sale_lines_sale` ON `sale_lines` (`sale_id`);--> statement-breakpoint
CREATE TABLE `sales` (
	`id` text PRIMARY KEY NOT NULL,
	`occurred_at` integer NOT NULL,
	`event_id` text,
	`payment_type_id` text,
	`payment_label` text NOT NULL,
	`subtotal_cents` integer NOT NULL,
	`discount_cents` integer DEFAULT 0 NOT NULL,
	`sale_discount_kind` text,
	`sale_discount_value` integer,
	`tax_mode` text NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	`tax_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	`cash_received_cents` integer,
	`cost_cents` real NOT NULL,
	`cost_incomplete` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_type_id`) REFERENCES `payment_types`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sales_occurred_at` ON `sales` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `sales_event` ON `sales` (`event_id`);--> statement-breakpoint
CREATE TABLE `saved_discounts` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`value` integer NOT NULL,
	`position` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
ALTER TABLE `expense_lines` ADD `product_id` text;--> statement-breakpoint
ALTER TABLE `product_movements` ADD `sale_line_id` text;--> statement-breakpoint
ALTER TABLE `product_movements` ADD `write_off_id` text;--> statement-breakpoint
ALTER TABLE `product_movements` ADD `expense_line_id` text;--> statement-breakpoint
CREATE INDEX `product_movements_sale_line` ON `product_movements` (`sale_line_id`);--> statement-breakpoint
CREATE INDEX `product_movements_write_off` ON `product_movements` (`write_off_id`);--> statement-breakpoint
CREATE INDEX `product_movements_expense_line` ON `product_movements` (`expense_line_id`);--> statement-breakpoint
ALTER TABLE `products` ADD `needs_count_at` integer;--> statement-breakpoint
ALTER TABLE `sessions` ADD `selling_at` integer;--> statement-breakpoint
ALTER TABLE `settings` ADD `tax_mode` text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `tax_rate_bps` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `write_offs` ADD `event_id` text;--> statement-breakpoint
INSERT INTO `payment_types` (`id`, `label`, `position`, `is_cash`) VALUES
('pay-cash', 'Cash', 0, 1),
('pay-card', 'Card', 1, 0),
('pay-venmo', 'Venmo', 2, 0),
('pay-other', 'Other', 3, 0);
