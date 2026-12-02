CREATE TABLE `recipe_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`sort_order` integer NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_categories_name_key_unique` ON `recipe_categories` (`name_key`);--> statement-breakpoint
ALTER TABLE `recipes` ADD `category_id` text REFERENCES recipe_categories(id);