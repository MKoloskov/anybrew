CREATE TABLE `progression` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`system_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`kind` text NOT NULL,
	`level` integer NOT NULL,
	`subject_id` text,
	`subject_name` text DEFAULT '' NOT NULL,
	`detail` text DEFAULT '{}' NOT NULL,
	`change_id` integer,
	`session` integer,
	`note` text,
	`hidden_at` integer,
	`undone_at` integer,
	`user_id` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`system_id`) REFERENCES `systems`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entity_id`) REFERENCES `entities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `progression_entity` ON `progression` (`entity_id`,`id`);--> statement-breakpoint
-- Characters that exist already get no invented past: one row says since when their progression is recorded.
INSERT INTO `progression` (`system_id`, `entity_id`, `kind`, `level`, `user_id`, `at`)
SELECT `system_id`, `id`, 'start', 0, '', CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM `entities` WHERE `type_key` = 'character';
