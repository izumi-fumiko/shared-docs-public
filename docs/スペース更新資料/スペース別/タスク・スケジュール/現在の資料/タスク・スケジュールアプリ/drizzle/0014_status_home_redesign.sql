ALTER TABLE `status_lines` ADD COLUMN `sub_value` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'self' WHERE `source` = 'user';
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'auto' WHERE `source` = 'schedule';
--> statement-breakpoint
UPDATE `status_lines` SET `group_name` = '人の状態' WHERE `group_name` = '泉さんの状態';
--> statement-breakpoint
UPDATE `status_lines` SET `group_name` = 'ツールの状態' WHERE `group_name` IN ('環境の状態', '会議室の状態');
--> statement-breakpoint
UPDATE `status_lines` SET `group_name` = '人の状態', `label` = '勤務' WHERE `label` = '同居人の勤務';
--> statement-breakpoint
UPDATE `status_lines` SET `label` = '専用ブラウザ' WHERE `label` = '専用ブラウザ（専用プロファイル）';
--> statement-breakpoint
UPDATE `status_lines` SET `label` = 'Discord 会議室' WHERE `label` = '使用状態';
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '在宅' WHERE `label` = '所在' AND `value` LIKE '在宅%';
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '起床' WHERE `label` = '就寝・起床';
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'self' WHERE `label` IN ('所在', '入浴', '就寝・起床');
--> statement-breakpoint
UPDATE `status_lines` SET `updated_at` = 1796303580000 WHERE `label` = '入浴';
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '未起動' WHERE `label` = 'Obsidian' AND `value` = '閉じている';
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '起動中' WHERE `label` = 'Obsidian' AND `value` = '開いている';
--> statement-breakpoint
UPDATE `status_lines` SET `source` = 'manual' WHERE `label` IN ('Obsidian', '専用ブラウザ');
--> statement-breakpoint
UPDATE `status_lines` SET `value` = 'リモート', `sub_value` = '退勤済み', `source` = 'auto' WHERE `label` = '勤務';
--> statement-breakpoint
UPDATE `status_lines` SET `value` = '夜間休止', `source` = 'auto' WHERE `label` = 'Discord 会議室';
--> statement-breakpoint
INSERT INTO `status_lines` (`group_name`, `label`, `value`, `note`, `source`, `updated_at`, `sort_order`, `sub_value`)
SELECT 'ツールの状態', 'Discord 魔術フォーラム', '使用中', '', 'auto', CAST(strftime('%s', 'now') AS INTEGER) * 1000, 13, ''
WHERE NOT EXISTS (SELECT 1 FROM `status_lines` WHERE `label` = 'Discord 魔術フォーラム');
--> statement-breakpoint
UPDATE `status_lines` SET `sort_order` = CASE `label`
  WHEN '所在' THEN 0
  WHEN '入浴' THEN 1
  WHEN '就寝・起床' THEN 2
  WHEN '勤務' THEN 3
  WHEN 'Obsidian' THEN 10
  WHEN '専用ブラウザ' THEN 11
  WHEN 'Discord 会議室' THEN 12
  WHEN 'Discord 魔術フォーラム' THEN 13
  WHEN '進行中の大きな作業' THEN 20
  WHEN '泉さんの返事待ち' THEN 21
  ELSE `sort_order` END;
