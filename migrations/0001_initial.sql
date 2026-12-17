CREATE TABLE `attempts` (
	`circle` text NOT NULL,
	`student` text NOT NULL,
	`bucket` integer NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`circle`, `student`, `bucket`)
);
--> statement-breakpoint
CREATE TABLE `attendance` (
	`circle` text NOT NULL,
	`student` text NOT NULL,
	`date` text NOT NULL,
	`state` text NOT NULL,
	`recorded` text NOT NULL,
	PRIMARY KEY(`circle`, `student`, `date`)
);
--> statement-breakpoint
CREATE TABLE `circles` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`admin` text NOT NULL,
	`access` text NOT NULL,
	`days` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`zone` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `circles_admin_unique` ON `circles` (`admin`);--> statement-breakpoint
CREATE UNIQUE INDEX `circles_access_unique` ON `circles` (`access`);--> statement-breakpoint
CREATE TABLE `students` (
	`id` text PRIMARY KEY NOT NULL,
	`circle` text NOT NULL,
	`name` text NOT NULL,
	`pin` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `students_circle_name_unique` ON `students` (`circle`,`name`);