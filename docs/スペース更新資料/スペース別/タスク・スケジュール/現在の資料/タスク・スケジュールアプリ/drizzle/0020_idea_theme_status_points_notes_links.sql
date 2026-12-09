ALTER TABLE `ideas` ADD COLUMN `theme` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ideas` ADD COLUMN `status` text DEFAULT 'considering' NOT NULL;
--> statement-breakpoint
CREATE TABLE `idea_points` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`idea_id` integer NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `idea_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`idea_id` integer NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `idea_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`idea_id` integer NOT NULL,
	`target_type` text NOT NULL,
	`target_id` integer NOT NULL
);
