ALTER TABLE `status_lines` ADD COLUMN `overtime` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '退勤済み', `sub_value` = 'リモート', `overtime` = 0 WHERE `label` = '勤務';
