CREATE TABLE `items_batch_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`generated_at` text NOT NULL,
	`total_batches` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `items_batch_received` (
	`batch` integer PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `items_staging` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch` integer NOT NULL,
	`position` integer NOT NULL,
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
