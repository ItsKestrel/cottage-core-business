CREATE TABLE `batch_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`item_id` text,
	`item_name` text,
	`prep_kit_id` text,
	`description` text,
	`qty` real,
	`unit` text,
	`qty_base` real,
	`unit_cost_cents` real,
	`cost_cents` real,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`prep_kit_id`) REFERENCES `prep_kits`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `batch_lines_batch` ON `batch_lines` (`batch_id`);--> statement-breakpoint
CREATE TABLE `batches` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`recipe_name` text NOT NULL,
	`product_id` text,
	`batches` integer NOT NULL,
	`expected_yield` integer NOT NULL,
	`made_count` integer NOT NULL,
	`frozen_count` integer NOT NULL,
	`cost_cents` real NOT NULL,
	`per_item_cents` real,
	`cost_incomplete` integer NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `batches_recipe_occurred` ON `batches` (`recipe_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `prep_kit_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`kit_id` text NOT NULL,
	`position` integer NOT NULL,
	`container_number` integer,
	`container_name` text,
	`item_id` text,
	`item_name` text NOT NULL,
	`qty` real NOT NULL,
	`unit` text NOT NULL,
	`qty_base` real,
	`unit_cost_cents` real,
	`cost_cents` real,
	FOREIGN KEY (`kit_id`) REFERENCES `prep_kits`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `prep_kit_lines_kit` ON `prep_kit_lines` (`kit_id`);--> statement-breakpoint
CREATE TABLE `prep_kits` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`recipe_name` text NOT NULL,
	`batches` integer NOT NULL,
	`combined` integer NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`cost_cents` real NOT NULL,
	`cost_incomplete` integer NOT NULL,
	`used_by_batch_id` text,
	`occurred_at` integer NOT NULL,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	`order_id` text,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `prep_kits_status_recipe` ON `prep_kits` (`status`,`recipe_id`);--> statement-breakpoint
CREATE TABLE `product_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`type` text NOT NULL,
	`fresh_delta` integer NOT NULL,
	`frozen_delta` integer NOT NULL,
	`unit_cost_cents` real,
	`batch_id` text,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`note` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `product_movements_product_occurred` ON `product_movements` (`product_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `write_offs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`subject` text NOT NULL,
	`prep_kit_id` text,
	`product_id` text,
	`qty` real NOT NULL,
	`cost_cents` real NOT NULL,
	`retail_cents` integer,
	`reason` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`prep_kit_id`) REFERENCES `prep_kits`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `products` ADD `fresh_qty` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `frozen_qty` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `avg_cost_cents` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `prep_kit_line_id` text;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `batch_line_id` text;--> statement-breakpoint
CREATE INDEX `stock_movements_prep_kit_line` ON `stock_movements` (`prep_kit_line_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_batch_line` ON `stock_movements` (`batch_line_id`);