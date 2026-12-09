CREATE TABLE `work_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`registry_id` text,
	`op` text NOT NULL,
	`change_content` text NOT NULL,
	`reason` text NOT NULL DEFAULT '',
	`source` text NOT NULL,
	`applicant` text NOT NULL,
	`submitted_at` text NOT NULL,
	`base_updated` text NOT NULL DEFAULT '',
	`status` text NOT NULL DEFAULT '申請中',
	`processing_started_at` text,
	`applied_at` text,
	`applied_registry_id` text NOT NULL DEFAULT '',
	`collation_result` text NOT NULL DEFAULT '',
	`failure_detail` text NOT NULL DEFAULT '',
	`completion_content` text NOT NULL DEFAULT '',
	`completion_condition` text NOT NULL DEFAULT '',
	`completion_evidence` text NOT NULL DEFAULT '',
	`completion_method` text NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE `work_change_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`change_id` integer NOT NULL,
	`event_type` text NOT NULL,
	`actor` text NOT NULL DEFAULT '',
	`detail` text NOT NULL DEFAULT '',
	`recorded_at` text NOT NULL
);
