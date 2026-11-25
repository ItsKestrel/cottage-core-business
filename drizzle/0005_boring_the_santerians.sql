CREATE TABLE `package_barcodes` (
	`code` text PRIMARY KEY NOT NULL,
	`package_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`package_id`) REFERENCES `packages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `package_barcodes_package` ON `package_barcodes` (`package_id`);--> statement-breakpoint
ALTER TABLE `settings` ADD `barcode_lookup` integer DEFAULT false NOT NULL;