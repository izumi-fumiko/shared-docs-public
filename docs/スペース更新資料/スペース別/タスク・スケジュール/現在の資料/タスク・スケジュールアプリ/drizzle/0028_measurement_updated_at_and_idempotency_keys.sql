ALTER TABLE `measurements` ADD COLUMN `updated_at` integer;
--> statement-breakpoint
UPDATE `measurements` SET `updated_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE `updated_at` IS NULL;
--> statement-breakpoint
CREATE TABLE `collection_idempotency_keys` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`collection` text NOT NULL,
	`key` text NOT NULL,
	`result_json` text NOT NULL,
	`created_at` integer NOT NULL
);
