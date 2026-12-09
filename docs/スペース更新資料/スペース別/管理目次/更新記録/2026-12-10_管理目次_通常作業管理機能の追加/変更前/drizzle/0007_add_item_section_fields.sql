ALTER TABLE `items` ADD COLUMN `summary` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `prerequisites` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `history` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `recommended_option` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `summary` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `prerequisites` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `history` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items_staging` ADD COLUMN `recommended_option` text DEFAULT '' NOT NULL;
