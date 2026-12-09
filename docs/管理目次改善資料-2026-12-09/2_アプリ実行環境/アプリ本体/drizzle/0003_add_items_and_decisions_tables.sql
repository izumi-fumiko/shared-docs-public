CREATE TABLE `items_import` (
	`id` integer PRIMARY KEY NOT NULL,
	`generated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `items` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`category` text NOT NULL,
	`subcategory` text NOT NULL,
	`state` text NOT NULL,
	`assignee` text NOT NULL,
	`assignee_chat_uuid` text NOT NULL,
	`waiting_on` text NOT NULL,
	`deadline` text NOT NULL,
	`updated` text NOT NULL,
	`completed_on` text NOT NULL,
	`decision_point` text NOT NULL,
	`recommendation` text NOT NULL,
	`options` text NOT NULL,
	`blocked_by` text NOT NULL,
	`record_path` text NOT NULL,
	`record_url` text NOT NULL,
	`included_ops` text NOT NULL,
	`excluded_ops` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `items_id_unique` ON `items` (`id`);
--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`registry_id` text NOT NULL,
	`op` text NOT NULL,
	`reason` text NOT NULL DEFAULT '',
	`choice` text NOT NULL DEFAULT '',
	`created_at` text NOT NULL,
	`reflected` integer NOT NULL DEFAULT 0,
	`cancelled` integer NOT NULL DEFAULT 0
);
