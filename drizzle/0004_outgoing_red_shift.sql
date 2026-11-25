CREATE INDEX `expense_lines_expense` ON `expense_lines` (`expense_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_expense_line` ON `stock_movements` (`expense_line_id`);