CREATE TABLE `pace_today` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`computed_at` text NOT NULL,
	`done_count` integer DEFAULT 0 NOT NULL,
	`total_count` integer DEFAULT 0 NOT NULL,
	`remaining_count` integer DEFAULT 0 NOT NULL,
	`text` text DEFAULT '' NOT NULL
);
