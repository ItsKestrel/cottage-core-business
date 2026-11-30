CREATE TABLE `item_measure_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`at` integer NOT NULL,
	`from_dimension` text NOT NULL,
	`from_display_unit` text NOT NULL,
	`to_dimension` text NOT NULL,
	`factor` real,
	`created_by` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `item_measure_changes_item_at` ON `item_measure_changes` (`item_id`,`at`);--> statement-breakpoint
ALTER TABLE `items` ADD `needs_count_at` integer;--> statement-breakpoint
ALTER TABLE `packages` ADD `needs_size` integer DEFAULT false NOT NULL;