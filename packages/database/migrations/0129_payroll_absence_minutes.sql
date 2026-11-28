ALTER TABLE `payroll_months` ADD `absence_minutes` int DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Approved payrolls kept only the total shortage. Their absent days are still on
-- record, and attendance in an approved month can no longer change, so the
-- absent part is counted again exactly as payroll counted it: each absence's
-- required minutes, twice for one without permission, never above the total.
UPDATE `payroll_months` payroll
SET payroll.`absence_minutes` = LEAST(payroll.`shortage_minutes`, (
  SELECT COALESCE(SUM(daily.`absence_required_minutes`
    * IF(daily.`without_permission_at` IS NULL, 1, 2)), 0)
  FROM `attendance_daily_records` daily
  WHERE daily.`employee_id` = payroll.`employee_id`
    AND daily.`status` = 'absence'
    AND daily.`attendance_date` BETWEEN payroll.`payroll_month` AND LAST_DAY(payroll.`payroll_month`)
));
