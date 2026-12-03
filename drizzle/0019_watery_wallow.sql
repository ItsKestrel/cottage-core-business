ALTER TABLE `users` ADD `areas` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `users` SET `areas` = '["selling","orders","kitchen","inventory","money","admin"]' WHERE `role` = 'owner';--> statement-breakpoint
UPDATE `users` SET `areas` = '["selling"]' WHERE `role` = 'helper';--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `role`;
