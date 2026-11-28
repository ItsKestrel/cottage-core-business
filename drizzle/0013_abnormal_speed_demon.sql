CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`phone` text,
	`email` text,
	`notes` text,
	`created_at` integer NOT NULL,
	`last_order_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_name_key_unique` ON `customers` (`name_key`);--> statement-breakpoint
CREATE TABLE `order_batches` (
	`order_id` text NOT NULL,
	`recipe_id` text NOT NULL,
	`batches` real NOT NULL,
	PRIMARY KEY(`order_id`, `recipe_id`),
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `order_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`product_id` text,
	`recipe_id` text,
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
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_lines_order` ON `order_lines` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`payment_type_id` text,
	`payment_label` text NOT NULL,
	`paid_on` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_type_id`) REFERENCES `payment_types`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_payments_order` ON `order_payments` (`order_id`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`number` integer NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`due_date` text NOT NULL,
	`due_time` text,
	`fulfilment` text DEFAULT 'pickup' NOT NULL,
	`due_note` text,
	`notes` text,
	`status` text DEFAULT 'new' NOT NULL,
	`status_auto` integer DEFAULT false NOT NULL,
	`discount_kind` text,
	`discount_value` integer,
	`tax_mode` text NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	`tax_rate_override_bps` integer,
	`subtotal_cents` integer NOT NULL,
	`discount_cents` integer DEFAULT 0 NOT NULL,
	`tax_cents` integer DEFAULT 0 NOT NULL,
	`total_cents` integer NOT NULL,
	`cost_cents` real DEFAULT 0 NOT NULL,
	`cost_incomplete` integer DEFAULT false NOT NULL,
	`picked_up_at` integer,
	`created_at` integer NOT NULL,
	`created_by` text,
	`cancelled_at` integer,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_number_unique` ON `orders` (`number`);--> statement-breakpoint
CREATE INDEX `orders_due` ON `orders` (`due_date`);--> statement-breakpoint
CREATE INDEX `orders_customer` ON `orders` (`customer_id`);--> statement-breakpoint
ALTER TABLE `expenses` ADD `event_id` text REFERENCES events(id);--> statement-breakpoint
ALTER TABLE `expenses` ADD `order_id` text REFERENCES orders(id);--> statement-breakpoint
ALTER TABLE `product_movements` ADD `order_line_id` text;--> statement-breakpoint
-- Hand-edited: drizzle-kit rebuilt `lots` and `make_sessions` to add the foreign key, but dropping
-- a parent table that has child rows fails at COMMIT (foreign_keys is ON and the PRAGMA is a no-op inside
-- the migration transaction). `order_id` was reserved and never written, so drop and re-add it with the FK.
ALTER TABLE `lots` DROP COLUMN `order_id`;--> statement-breakpoint
ALTER TABLE `lots` ADD `order_id` text REFERENCES orders(id);--> statement-breakpoint
ALTER TABLE `make_sessions` DROP COLUMN `order_id`;--> statement-breakpoint
ALTER TABLE `make_sessions` ADD `order_id` text REFERENCES orders(id);
