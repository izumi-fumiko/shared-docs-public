CREATE TABLE `reading_progress` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`group_name` text DEFAULT 'deadline' NOT NULL,
	`title` text NOT NULL,
	`progress_text` text DEFAULT '' NOT NULL,
	`today_goal_text` text DEFAULT '' NOT NULL,
	`deadline_text` text DEFAULT '' NOT NULL,
	`pace_text` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`current_chapter` real,
	`goal_chapter` real,
	`updated_at` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
