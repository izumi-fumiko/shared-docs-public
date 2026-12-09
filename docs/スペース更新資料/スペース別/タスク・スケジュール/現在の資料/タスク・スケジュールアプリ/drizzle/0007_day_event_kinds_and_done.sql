CREATE TABLE `day_events_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `title` text NOT NULL,
  `date` text NOT NULL,
  `kind` text NOT NULL DEFAULT 'range',
  `start_time` text NOT NULL,
  `end_time` text,
  `done` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `day_events_new` (`id`, `title`, `date`, `kind`, `start_time`, `end_time`, `done`, `created_at`)
SELECT `id`, `title`, `date`, 'range', `start_time`, `end_time`, 0, `created_at` FROM `day_events`;
--> statement-breakpoint
DROP TABLE `day_events`;
--> statement-breakpoint
ALTER TABLE `day_events_new` RENAME TO `day_events`;
