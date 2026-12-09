CREATE TABLE `refresh_record` (
	`id` integer PRIMARY KEY NOT NULL,
	`generated_at` text NOT NULL,
	`import_result` text NOT NULL,
	`collation_result` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`recorded_at` text NOT NULL,
	`last_ok_collation_at` text
);
