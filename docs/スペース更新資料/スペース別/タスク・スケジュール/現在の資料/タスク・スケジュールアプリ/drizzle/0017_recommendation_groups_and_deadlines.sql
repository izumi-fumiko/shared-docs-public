ALTER TABLE `recommendations` ADD COLUMN `group_name` text DEFAULT 'deadline' NOT NULL;
--> statement-breakpoint
ALTER TABLE `recommendations` ADD COLUMN `deadline` text;
--> statement-breakpoint
DELETE FROM `recommendations`;
--> statement-breakpoint
INSERT INTO `recommendations` (`badge`, `title`, `body`, `group_name`, `deadline`, `sort_order`) VALUES ('いちばんおすすめ', 'チー付与を読むこと', '締切は明日2026-12-04 12:00。残りは80話から99話の20話で、今夜が読む時間の中心です。', 'deadline', '2026-12-04T12:00', 0);
--> statement-breakpoint
INSERT INTO `recommendations` (`badge`, `title`, `body`, `group_name`, `deadline`, `sort_order`) VALUES ('', 'シャワーか入浴', '', 'deadline', NULL, 1);
--> statement-breakpoint
INSERT INTO `recommendations` (`badge`, `title`, `body`, `group_name`, `deadline`, `sort_order`) VALUES ('', '歯磨き', '', 'deadline', NULL, 2);
--> statement-breakpoint
INSERT INTO `recommendations` (`badge`, `title`, `body`, `group_name`, `deadline`, `sort_order`) VALUES ('', '占いスペースの設計', '', 'other', NULL, 0);
