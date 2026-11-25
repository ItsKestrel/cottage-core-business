CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`price_cents` integer NOT NULL,
	`taxable` integer DEFAULT true NOT NULL,
	`for_sale` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`color` text,
	`photo` text,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_name_key_unique` ON `products` (`name_key`);--> statement-breakpoint
CREATE TABLE `recipe_containers` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`number` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_containers_recipe` ON `recipe_containers` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `recipe_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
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
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`container_id`) REFERENCES `recipe_containers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_lines_recipe` ON `recipe_lines` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`yield_count` integer NOT NULL,
	`product_id` text,
	`method` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`photo` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_name_key_unique` ON `recipes` (`name_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_product_id_unique` ON `recipes` (`product_id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `baking_seen_at` integer;--> statement-breakpoint
ALTER TABLE `settings` ADD `margin_warning_percent` integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `baking_lock_minutes` integer DEFAULT 60 NOT NULL;