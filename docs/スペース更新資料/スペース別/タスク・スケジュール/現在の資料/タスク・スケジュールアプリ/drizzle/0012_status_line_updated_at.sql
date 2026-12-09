ALTER TABLE `status_lines` ADD COLUMN `updated_at` integer;
--> statement-breakpoint
UPDATE `status_lines`
SET `updated_at` = CAST(strftime('%s', substr(`note`, 1, 16), '-9 hours') AS INTEGER) * 1000
WHERE strftime('%s', substr(`note`, 1, 16)) IS NOT NULL;
