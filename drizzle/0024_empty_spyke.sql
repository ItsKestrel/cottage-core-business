CREATE TABLE `event_supplies` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer NOT NULL,
	`containers` integer NOT NULL,
	`qty_each` real NOT NULL,
	`unit` text NOT NULL,
	`qty_each_base` real NOT NULL,
	`taken_at` integer,
	`came_back` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `event_supplies_event` ON `event_supplies` (`event_id`);--> statement-breakpoint
CREATE TABLE `order_extras` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer NOT NULL,
	`qty` real NOT NULL,
	`unit` text NOT NULL,
	`qty_base` real NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_extras_order` ON `order_extras` (`order_id`);--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `event_supply_id` text;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD `order_extra_id` text;--> statement-breakpoint
CREATE INDEX `stock_movements_event_supply` ON `stock_movements` (`event_supply_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_order_extra` ON `stock_movements` (`order_extra_id`);