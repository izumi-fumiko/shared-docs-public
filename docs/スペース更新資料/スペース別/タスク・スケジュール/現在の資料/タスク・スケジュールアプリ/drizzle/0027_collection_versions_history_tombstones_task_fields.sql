CREATE TABLE `collection_versions` (
	`collection` text PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `collection_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`collection` text NOT NULL,
	`action` text NOT NULL,
	`actor` text,
	`before_json` text NOT NULL,
	`after_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deleted_day_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`deleted_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `recommendations` ADD COLUMN `updated_at` integer;
--> statement-breakpoint
ALTER TABLE `tasks` ADD COLUMN `source_ref` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `tasks` ADD COLUMN `deadline` text;
--> statement-breakpoint
ALTER TABLE `tasks` ADD COLUMN `registry_id` text DEFAULT '' NOT NULL;
