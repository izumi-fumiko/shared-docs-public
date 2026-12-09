ALTER TABLE `tasks` ADD COLUMN `category` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `tasks` SET `category` = '継之の細かい作業' WHERE `id` IN (10, 11, 12, 17, 19, 20);
