-- U13: the session of an entry is worked out from the dates of the session logs. A number the app filled
-- in (U11, marked "from the session log") is dropped, so the entry goes to auto; a number typed by hand stays.
UPDATE `progression` SET `session` = NULL WHERE `session_from_log` = 1;--> statement-breakpoint
ALTER TABLE `progression` DROP COLUMN `session_from_log`;
