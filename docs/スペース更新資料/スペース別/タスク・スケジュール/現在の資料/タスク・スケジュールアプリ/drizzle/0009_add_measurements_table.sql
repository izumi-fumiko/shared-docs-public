CREATE TABLE `measurements` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `project_id` integer NOT NULL,
  `person` text NOT NULL,
  `label` text NOT NULL,
  `arrival_date` text NOT NULL,
  `calendar_days` real NOT NULL,
  `idle_days` real DEFAULT 0 NOT NULL,
  `basis` text DEFAULT '' NOT NULL
);
