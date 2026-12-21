ALTER TABLE `erp_bookings` ADD `discount_kind` enum('percentage','fixed');--> statement-breakpoint
ALTER TABLE `erp_bookings` ADD `discount_value` decimal(14,2);--> statement-breakpoint
ALTER TABLE `erp_bookings` ADD CONSTRAINT `erp_bookings_discount_pair` CHECK ((`erp_bookings`.`discount_kind` is null) = (`erp_bookings`.`discount_value` is null));