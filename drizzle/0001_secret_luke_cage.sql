CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`kind` text NOT NULL,
	`category` text,
	`dimension` text NOT NULL,
	`display_unit` text NOT NULL,
	`grams_per_ml` real,
	`grams_per_each` real,
	`minimum_base` real,
	`cost_window` integer,
	`on_hand_base` real DEFAULT 0 NOT NULL,
	`avg_cost_cents_per_base` real DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `items_name_key_unique` ON `items` (`name_key`);--> statement-breakpoint
CREATE TABLE `packages` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`label` text NOT NULL,
	`size_base` real NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`type` text NOT NULL,
	`qty_base` real NOT NULL,
	`unit_cost_cents` real,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`note` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stock_movements_item_occurred` ON `stock_movements` (`item_id`,`occurred_at`);--> statement-breakpoint
ALTER TABLE `settings` ADD `cost_window` integer DEFAULT 3 NOT NULL;