CREATE TABLE `changes` (
	`n` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`table_name` text NOT NULL,
	`row_key` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `edit_history` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`record_id` text NOT NULL,
	`before` text NOT NULL,
	`photo` text,
	`at` integer NOT NULL,
	`user_id` text
);
--> statement-breakpoint
CREATE INDEX `edit_history_record` ON `edit_history` (`kind`,`record_id`,`at`);--> statement-breakpoint
CREATE TABLE `sync_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`token_hash` text,
	`created_at` integer NOT NULL,
	`last_sync_at` integer,
	`received_n` integer DEFAULT 0 NOT NULL,
	`last_action_at` integer,
	`last_action_time` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sync_id_matches` (
	`device_id` text NOT NULL,
	`from_id` text NOT NULL,
	`to_id` text NOT NULL,
	PRIMARY KEY(`device_id`, `from_id`)
);
--> statement-breakpoint
CREATE TABLE `sync_receipts` (
	`action_id` text PRIMARY KEY NOT NULL,
	`device_id` text NOT NULL,
	`answer` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`identity` text NOT NULL,
	`business` text NOT NULL,
	`recording` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
INSERT INTO `sync_state` (`id`, `identity`, `business`, `recording`) VALUES (1, lower(hex(randomblob(16))), lower(hex(randomblob(16))), 0);
