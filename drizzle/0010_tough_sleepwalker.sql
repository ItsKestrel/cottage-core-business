DELETE FROM `batch_lines`;--> statement-breakpoint
DELETE FROM `prep_kit_lines`;--> statement-breakpoint
DELETE FROM `product_movements`;--> statement-breakpoint
DELETE FROM `write_offs`;--> statement-breakpoint
DELETE FROM `batches`;--> statement-breakpoint
DELETE FROM `prep_kits`;--> statement-breakpoint
DELETE FROM `recipe_lines`;--> statement-breakpoint
DELETE FROM `recipe_containers`;--> statement-breakpoint
DELETE FROM `recipes`;--> statement-breakpoint
DELETE FROM `stock_movements` WHERE `type` IN ('prep', 'kit_return', 'batch');--> statement-breakpoint
UPDATE `products` SET `fresh_qty` = 0, `frozen_qty` = 0, `avg_cost_cents` = 0;--> statement-breakpoint
UPDATE `items` SET `on_hand_base` = coalesce((SELECT c.`counted_base` FROM `stock_movements` c WHERE c.`item_id` = `items`.`id` AND c.`voided_at` IS NULL AND c.`counted_base` IS NOT NULL ORDER BY c.`occurred_at` DESC, c.`created_at` DESC, c.`id` DESC LIMIT 1), 0) + coalesce((SELECT sum(m.`qty_base`) FROM `stock_movements` m WHERE m.`item_id` = `items`.`id` AND m.`voided_at` IS NULL AND m.`counted_base` IS NULL AND NOT EXISTS (SELECT 1 FROM `stock_movements` c2 WHERE c2.`item_id` = m.`item_id` AND c2.`voided_at` IS NULL AND c2.`counted_base` IS NOT NULL AND (c2.`occurred_at`, c2.`created_at`, c2.`id`) > (m.`occurred_at`, m.`created_at`, m.`id`))), 0);--> statement-breakpoint
CREATE TABLE `lot_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`lot_id` text NOT NULL,
	`from_location` text NOT NULL,
	`to_location` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	FOREIGN KEY (`lot_id`) REFERENCES `lots`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `lots` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`session_id` text,
	`item_name` text NOT NULL,
	`location` text NOT NULL,
	`made_base` real NOT NULL,
	`remaining_base` real NOT NULL,
	`base_per_batch` real NOT NULL,
	`unit_label` text NOT NULL,
	`unit_cost_cents` real,
	`kit` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`occurred_at` integer NOT NULL,
	`closed_at` integer,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	`order_id` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `make_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `lots_item_status` ON `lots` (`item_id`,`status`);--> statement-breakpoint
CREATE TABLE `make_session_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`stage_id` text,
	`stage_name` text,
	`container_number` integer,
	`container_name` text,
	`item_id` text,
	`item_name` text,
	`lot_id` text,
	`description` text,
	`qty` real,
	`unit` text,
	`qty_base` real,
	`unit_cost_cents` real,
	`cost_cents` real,
	FOREIGN KEY (`session_id`) REFERENCES `make_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `make_session_lines_session` ON `make_session_lines` (`session_id`);--> statement-breakpoint
CREATE TABLE `make_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`recipe_name` text NOT NULL,
	`parent_session_id` text,
	`batches` real NOT NULL,
	`start_stage_id` text,
	`stop_stage_id` text,
	`stop_stage_name` text,
	`cost_cents` real NOT NULL,
	`cost_incomplete` integer NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	`order_id` text,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `pack_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`item_id` text,
	`item_name` text NOT NULL,
	`lot_id` text,
	`qty` real NOT NULL,
	`unit` text NOT NULL,
	`qty_base` real,
	`unit_cost_cents` real,
	`cost_cents` real,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pack_lines_pack` ON `pack_lines` (`pack_id`);--> statement-breakpoint
CREATE TABLE `packs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`product_name` text NOT NULL,
	`packs` integer NOT NULL,
	`location` text NOT NULL,
	`cost_cents` real NOT NULL,
	`per_pack_cents` real,
	`cost_incomplete` integer NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `packs_product_occurred` ON `packs` (`product_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `product_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`qty` real NOT NULL,
	`unit` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `product_lines_product` ON `product_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `recipe_stages` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`stores` integer DEFAULT false NOT NULL,
	`kit` integer DEFAULT false NOT NULL,
	`unit_kind` text,
	`count_label` text,
	`amount_per_batch` real,
	`output_item_id` text,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`output_item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_stages_output_item_id_unique` ON `recipe_stages` (`output_item_id`);--> statement-breakpoint
CREATE INDEX `recipe_stages_recipe` ON `recipe_stages` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `recipe_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`position` integer NOT NULL,
	`text` text NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `recipe_stages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_steps_recipe` ON `recipe_steps` (`recipe_id`);--> statement-breakpoint
DROP TABLE `batch_lines`;--> statement-breakpoint
DROP TABLE `batches`;--> statement-breakpoint
DROP TABLE `prep_kit_lines`;--> statement-breakpoint
DROP TABLE `prep_kits`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_product_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`type` text NOT NULL,
	`fresh_delta` integer NOT NULL,
	`frozen_delta` integer NOT NULL,
	`unit_cost_cents` real,
	`pack_id` text,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`note` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_product_movements`("id", "product_id", "type", "fresh_delta", "frozen_delta", "unit_cost_cents", "pack_id", "occurred_at", "created_at", "created_by", "note", "voided_at", "void_reason") SELECT "id", "product_id", "type", "fresh_delta", "frozen_delta", "unit_cost_cents", "batch_id", "occurred_at", "created_at", "created_by", "note", "voided_at", "void_reason" FROM `product_movements`;--> statement-breakpoint
DROP TABLE `product_movements`;--> statement-breakpoint
ALTER TABLE `__new_product_movements` RENAME TO `product_movements`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `product_movements_product_occurred` ON `product_movements` (`product_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `__new_recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`yield_count` integer NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`photo` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_recipes`("id", "name", "name_key", "yield_count", "notes", "photo", "created_at", "updated_at", "archived_at") SELECT "id", "name", "name_key", "yield_count", "notes", "photo", "created_at", "updated_at", "archived_at" FROM `recipes`;--> statement-breakpoint
DROP TABLE `recipes`;--> statement-breakpoint
ALTER TABLE `__new_recipes` RENAME TO `recipes`;--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_name_key_unique` ON `recipes` (`name_key`);--> statement-breakpoint
CREATE TABLE `__new_write_offs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`subject` text NOT NULL,
	`lot_id` text,
	`product_id` text,
	`qty` real NOT NULL,
	`cost_cents` real NOT NULL,
	`retail_cents` integer,
	`reason` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`voided_at` integer,
	`void_reason` text,
	FOREIGN KEY (`lot_id`) REFERENCES `lots`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_write_offs`("id", "kind", "subject", "lot_id", "product_id", "qty", "cost_cents", "retail_cents", "reason", "occurred_at", "created_at", "created_by", "voided_at", "void_reason") SELECT "id", "kind", "subject", "prep_kit_id", "product_id", "qty", "cost_cents", "retail_cents", "reason", "occurred_at", "created_at", "created_by", "voided_at", "void_reason" FROM `write_offs`;--> statement-breakpoint
DROP TABLE `write_offs`;--> statement-breakpoint
ALTER TABLE `__new_write_offs` RENAME TO `write_offs`;--> statement-breakpoint
DROP INDEX `stock_movements_prep_kit_line`;--> statement-breakpoint
DROP INDEX `stock_movements_batch_line`;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `make_line_id` text;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `pack_line_id` text;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `lot_id` text;--> statement-breakpoint
CREATE INDEX `stock_movements_make_line` ON `stock_movements` (`make_line_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_pack_line` ON `stock_movements` (`pack_line_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_lot` ON `stock_movements` (`lot_id`);--> statement-breakpoint
ALTER TABLE `stock_movements` DROP COLUMN `prep_kit_line_id`;--> statement-breakpoint
ALTER TABLE `stock_movements` DROP COLUMN `batch_line_id`;--> statement-breakpoint
DROP TABLE `recipe_lines`;--> statement-breakpoint
DROP TABLE `recipe_containers`;--> statement-breakpoint
CREATE TABLE `recipe_containers` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`number` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `recipe_stages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_containers_recipe` ON `recipe_containers` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `recipe_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`item_id` text,
	`qty` real,
	`unit` text,
	`container_id` text,
	`per` text,
	`description` text,
	`cost_cents` integer,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `recipe_stages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`container_id`) REFERENCES `recipe_containers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_lines_recipe` ON `recipe_lines` (`recipe_id`);