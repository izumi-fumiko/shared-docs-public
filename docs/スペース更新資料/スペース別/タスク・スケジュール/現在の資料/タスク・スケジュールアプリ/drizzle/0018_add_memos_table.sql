CREATE TABLE `memos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`time` text NOT NULL,
	`text` text NOT NULL,
	`work_id` text,
	`phase_id` text,
	`progress` real,
	`key` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memos_key_unique` ON `memos` (`key`);
