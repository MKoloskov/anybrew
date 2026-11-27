CREATE TABLE `request_files` (
	`id` text PRIMARY KEY NOT NULL,
	`system_id` text NOT NULL,
	`message_id` text,
	`position` integer DEFAULT 0 NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`system_id`) REFERENCES `systems`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `request_messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `request_files_message` ON `request_files` (`message_id`);--> statement-breakpoint
CREATE INDEX `request_files_waiting` ON `request_files` (`created_by`,`message_id`);