CREATE TABLE `cases` (
  `id` text PRIMARY KEY NOT NULL,
  `mode` text NOT NULL,
  `status` text NOT NULL,
  `source` text NOT NULL,
  `title` text NOT NULL,
  `industry` text,
  `role` text,
  `frequency` text,
  `interview_notes` text NOT NULL,
  `workflow_outline` text,
  `tags` text NOT NULL DEFAULT '[]',
  `category` text,
  `deleted_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cases_status_idx` ON `cases` (`status`);
--> statement-breakpoint
CREATE INDEX `cases_mode_idx` ON `cases` (`mode`);
--> statement-breakpoint
CREATE INDEX `cases_source_idx` ON `cases` (`source`);
--> statement-breakpoint
CREATE INDEX `cases_deleted_at_idx` ON `cases` (`deleted_at`);
--> statement-breakpoint
CREATE TABLE `workflow_graphs` (
  `id` text PRIMARY KEY NOT NULL,
  `case_id` text NOT NULL,
  `nodes` text NOT NULL DEFAULT '[]',
  `edges` text NOT NULL DEFAULT '[]',
  `layout` text NOT NULL DEFAULT '{}',
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`case_id`) REFERENCES `cases` (`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `llm_comparisons` (
  `id` text PRIMARY KEY NOT NULL,
  `case_id` text NOT NULL,
  `provider` text,
  `official_score` integer,
  `llm_suggested_score` integer,
  `analysis` text,
  `status` text NOT NULL DEFAULT 'pending',
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`case_id`) REFERENCES `cases` (`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `llm_comparisons_case_id_idx` ON `llm_comparisons` (`case_id`);
--> statement-breakpoint
CREATE TABLE `revision_suggestions` (
  `id` text PRIMARY KEY NOT NULL,
  `case_id` text NOT NULL,
  `source` text NOT NULL,
  `content` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending',
  `note` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`case_id`) REFERENCES `cases` (`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `revision_suggestions_case_idx` ON `revision_suggestions` (`case_id`);
--> statement-breakpoint
CREATE TABLE `settings` (
  `id` text PRIMARY KEY NOT NULL,
  `value` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `settings_updated_at_idx` ON `settings` (`updated_at`);
