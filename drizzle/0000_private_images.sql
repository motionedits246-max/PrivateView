CREATE TABLE `private_images` (
  `id` TEXT PRIMARY KEY NOT NULL,
  `owner` TEXT NOT NULL,
  `created_at` INTEGER NOT NULL,
  `expires_at` INTEGER NOT NULL,
  `protected` INTEGER NOT NULL CHECK (`protected` IN (0, 1)),
  `payload` BLOB NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX `private_images_owner_created` ON `private_images` (`owner`, `created_at` DESC);
