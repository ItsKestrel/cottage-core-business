CREATE TABLE `event_menu_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`product_id` text NOT NULL,
	`position` integer NOT NULL,
	`qty` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_menu_lines_event_product` ON `event_menu_lines` (`event_id`,`product_id`);