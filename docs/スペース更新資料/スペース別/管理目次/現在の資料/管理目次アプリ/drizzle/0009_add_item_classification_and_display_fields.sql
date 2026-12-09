ALTER TABLE `items` ADD COLUMN `responsibility` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `task_nature` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `display_policy` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `display_from` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `review_at` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `parent_item_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `responsibility` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `task_nature` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `display_policy` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `display_from` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `review_at` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `parent_item_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_responsibility` text;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_task_nature` text;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_display_policy` text;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_display_from` text;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_review_at` text;
--> statement-breakpoint
ALTER TABLE `work_changes` ADD COLUMN `new_parent_item_id` text;
