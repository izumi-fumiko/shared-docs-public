CREATE TABLE `projects_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT,
  `parent_id` integer,
  `title` text NOT NULL,
  `kind` text NOT NULL DEFAULT 'other',
  `owner` text NOT NULL DEFAULT 'joint',
  `start_date` text NOT NULL,
  `deadline` text,
  `venue` text NOT NULL DEFAULT '',
  `status` text NOT NULL DEFAULT 'active',
  `note` text NOT NULL DEFAULT '',
  `updated_at` text,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `projects_new` (`id`, `parent_id`, `title`, `kind`, `owner`, `start_date`, `deadline`, `venue`, `status`, `note`, `updated_at`, `created_at`)
SELECT `id`, `parent_id`, `title`, `kind`, `owner`, `start_date`, `deadline`, `venue`, `status`, `note`, `updated_at`, `created_at` FROM `projects`;
--> statement-breakpoint
DROP TABLE `projects`;
--> statement-breakpoint
ALTER TABLE `projects_new` RENAME TO `projects`;
