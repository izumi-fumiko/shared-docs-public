ALTER TABLE `day_events` ADD COLUMN `done_at` text;
--> statement-breakpoint
ALTER TABLE `day_events` ADD COLUMN `priority` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `interruptions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `date` text NOT NULL,
  `title` text NOT NULL,
  `minutes` integer,
  `created_at` integer NOT NULL
);
