CREATE TABLE `idea_tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`idea_id` integer NOT NULL,
	`tag` text NOT NULL
);
