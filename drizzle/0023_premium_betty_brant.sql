CREATE TABLE `item_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`dimension` text NOT NULL,
	`unit` text NOT NULL,
	`count_label` text,
	`yield_base` real NOT NULL,
	`needs_yield` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `item_variants_name_key_unique` ON `item_variants` (`name_key`);--> statement-breakpoint
CREATE INDEX `item_variants_item` ON `item_variants` (`item_id`);--> statement-breakpoint
ALTER TABLE `make_session_lines` ADD `variant_id` text;--> statement-breakpoint
ALTER TABLE `make_session_lines` ADD `variant_name` text;--> statement-breakpoint
ALTER TABLE `recipe_lines` ADD `variant_id` text REFERENCES item_variants(id);