ALTER TABLE `status_lines` ADD COLUMN `source` text;
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'user'
WHERE `note` LIKE '%申告%' OR `note` LIKE '%泉さんの決定%';
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'schedule'
WHERE `source` IS NULL AND `note` LIKE '%基本形に合わせて%';
--> statement-breakpoint
UPDATE `status_lines` SET `note` = '';
