CREATE TABLE `char_limits` (
	`id` integer PRIMARY KEY NOT NULL,
	`decision_point` integer NOT NULL,
	`recommendation` integer NOT NULL,
	`option_value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rejected_items` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`registry_id` text NOT NULL,
	`field` text NOT NULL,
	`char_count` integer NOT NULL,
	`limit_value` integer NOT NULL,
	`generated_at` text NOT NULL
);
