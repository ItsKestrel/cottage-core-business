CREATE TABLE `tills` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`event_id` text,
	`day` text,
	`start_cents` integer,
	`start_set_at` integer,
	`counted_cents` integer,
	`counted_set_at` integer,
	`updated_at` integer NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tills_key_unique` ON `tills` (`key`);