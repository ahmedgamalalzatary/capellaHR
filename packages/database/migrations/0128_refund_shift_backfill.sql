DROP TRIGGER `erp_invoice_reversals_validate_finalize`;--> statement-breakpoint
DROP TRIGGER `erp_invoice_reversals_apply_finalize`;--> statement-breakpoint
-- Before refunds needed an open shift, a refund (and one early void) made while
-- no till was open was stored with no shift, so its money came off no drawer.
-- Each one moves to the nearest shift of its branch that opened at or before it,
-- which is the shift that had just closed; a row older than every shift of its
-- branch takes the first one after. The finalize guard forbids touching a
-- finalized reversal, and apply_finalize would book the reversal on its invoice
-- a second time, so both are lifted for this one update and put back unchanged.
UPDATE `erp_invoice_reversals` reversal
SET reversal.`cashier_session_id` = COALESCE(
  (SELECT earlier.`id` FROM `erp_cashier_sessions` earlier
    WHERE earlier.`branch_id` = reversal.`branch_id`
      AND earlier.`opened_at` <= reversal.`created_at`
    ORDER BY earlier.`opened_at` DESC, earlier.`id` DESC LIMIT 1),
  (SELECT later.`id` FROM `erp_cashier_sessions` later
    WHERE later.`branch_id` = reversal.`branch_id`
      AND later.`opened_at` > reversal.`created_at`
    ORDER BY later.`opened_at` ASC, later.`id` ASC LIMIT 1)
)
WHERE reversal.`status` = 'finalized' AND reversal.`cashier_session_id` IS NULL;--> statement-breakpoint
CREATE TRIGGER `erp_invoice_reversals_apply_finalize`
AFTER UPDATE ON `erp_invoice_reversals`
FOR EACH ROW
BEGIN
  DECLARE fully_reversed INT DEFAULT 0;
  DECLARE cash_payout DECIMAL(14,2) DEFAULT 0.00;
  SELECT COALESCE(SUM(cash_amount), 0.00) INTO cash_payout
    FROM `erp_invoice_reversal_payments` WHERE reversal_id = NEW.id;
  SELECT NOT EXISTS (
    SELECT 1 FROM `erp_invoice_lines` original_line
    LEFT JOIN (
      SELECT reversal_line.invoice_line_id, SUM(reversal_line.quantity) quantity
      FROM `erp_invoice_reversal_lines` reversal_line
      JOIN `erp_invoice_reversals` reversal ON reversal.id = reversal_line.reversal_id
      WHERE reversal.invoice_id = NEW.invoice_id AND reversal.status = 'finalized'
      GROUP BY reversal_line.invoice_line_id
    ) reversed ON reversed.invoice_line_id = original_line.id
    WHERE original_line.invoice_id = NEW.invoice_id
      AND COALESCE(reversed.quantity, 0) <> original_line.quantity
  ) INTO fully_reversed;
  UPDATE `erp_invoices` SET
    settlement_status = CASE
      WHEN credited_amount + NEW.total + amount_paid - cash_payout = total THEN 'settled'
      ELSE 'open'
    END,
    credited_amount = credited_amount + NEW.total,
    amount_paid = amount_paid - cash_payout,
    status = CASE
      WHEN NEW.type = 'void' THEN 'voided'
      WHEN fully_reversed = 1 THEN 'refunded'
      ELSE 'partially_refunded'
    END
  WHERE id = NEW.invoice_id;
END;
--> statement-breakpoint
CREATE TRIGGER `erp_invoice_reversals_validate_finalize`
BEFORE UPDATE ON `erp_invoice_reversals`
FOR EACH ROW
BEGIN
  IF OLD.status <> 'pending' OR NEW.status <> 'finalized'
    OR NOT (NEW.invoice_id <=> OLD.invoice_id)
    OR NOT (NEW.branch_id <=> OLD.branch_id)
    OR NOT (NEW.type <=> OLD.type)
    OR NOT (NEW.idempotency_key <=> OLD.idempotency_key)
    OR NOT (NEW.reason <=> OLD.reason)
    OR NOT (NEW.acting_account_id <=> OLD.acting_account_id)
    OR NOT (NEW.approving_account_id <=> OLD.approving_account_id)
    OR NOT (NEW.gross_amount <=> OLD.gross_amount)
    OR NOT (NEW.discount_amount <=> OLD.discount_amount)
    OR NOT (NEW.tax_amount <=> OLD.tax_amount)
    OR NOT (NEW.total <=> OLD.total)
    OR NOT (NEW.business_date <=> OLD.business_date)
    OR NOT (NEW.created_at <=> OLD.created_at) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversal facts are immutable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM `erp_invoice_reversal_lines` WHERE reversal_id = NEW.id)
    OR EXISTS (
      SELECT 1 FROM `erp_invoice_reversal_lines` reversal_line
      JOIN `erp_invoice_lines` original_line ON original_line.id = reversal_line.invoice_line_id
      WHERE reversal_line.reversal_id = NEW.id
        AND (reversal_line.invoice_id <> NEW.invoice_id
          OR reversal_line.branch_id <> NEW.branch_id
          OR original_line.invoice_id <> NEW.invoice_id
          OR original_line.branch_id <> NEW.branch_id)
    )
    OR (SELECT COALESCE(SUM(gross_amount), 0.00) FROM `erp_invoice_reversal_lines` WHERE reversal_id = NEW.id) <> NEW.gross_amount
    OR (SELECT COALESCE(SUM(discount_amount), 0.00) FROM `erp_invoice_reversal_lines` WHERE reversal_id = NEW.id) <> NEW.discount_amount
    OR (SELECT COALESCE(SUM(tax_amount), 0.00) FROM `erp_invoice_reversal_lines` WHERE reversal_id = NEW.id) <> NEW.tax_amount
    OR (SELECT COALESCE(SUM(total), 0.00) FROM `erp_invoice_reversal_lines` WHERE reversal_id = NEW.id) <> NEW.total THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversal totals are incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT reversal_line.gross_amount, reversal_line.discount_amount,
        reversal_line.tax_amount, reversal_line.total, reversal_line.quantity,
        original_line.unit_price, original_line.quantity original_quantity,
        COALESCE(prior.quantity, 0) prior_quantity,
        ROUND(invoice.discount_amount * (
          SELECT COALESCE(SUM(prefix.line_total), 0.00) FROM `erp_invoice_lines` prefix
          WHERE prefix.invoice_id = original_line.invoice_id
            AND prefix.line_number <= original_line.line_number
        ) / invoice.subtotal, 2) - ROUND(invoice.discount_amount * (
          SELECT COALESCE(SUM(prefix.line_total), 0.00) FROM `erp_invoice_lines` prefix
          WHERE prefix.invoice_id = original_line.invoice_id
            AND prefix.line_number < original_line.line_number
        ) / invoice.subtotal, 2) allocated_discount,
        ROUND(invoice.tax_amount * (
          SELECT COALESCE(SUM(prefix.line_total), 0.00) FROM `erp_invoice_lines` prefix
          WHERE prefix.invoice_id = original_line.invoice_id
            AND prefix.line_number <= original_line.line_number
        ) / invoice.subtotal, 2) - ROUND(invoice.tax_amount * (
          SELECT COALESCE(SUM(prefix.line_total), 0.00) FROM `erp_invoice_lines` prefix
          WHERE prefix.invoice_id = original_line.invoice_id
            AND prefix.line_number < original_line.line_number
        ) / invoice.subtotal, 2) allocated_tax
      FROM `erp_invoice_reversal_lines` reversal_line
      JOIN `erp_invoice_lines` original_line ON original_line.id = reversal_line.invoice_line_id
        AND original_line.invoice_id = NEW.invoice_id
        AND original_line.branch_id = NEW.branch_id
      JOIN `erp_invoices` invoice ON invoice.id = original_line.invoice_id
        AND invoice.id = NEW.invoice_id
        AND invoice.branch_id = NEW.branch_id
      LEFT JOIN (
        SELECT prior_line.invoice_line_id, SUM(prior_line.quantity) quantity
        FROM `erp_invoice_reversal_lines` prior_line
        JOIN `erp_invoice_reversals` prior_reversal ON prior_reversal.id = prior_line.reversal_id
        WHERE prior_reversal.status = 'finalized'
          AND prior_reversal.invoice_id = NEW.invoice_id
        GROUP BY prior_line.invoice_line_id
      ) prior ON prior.invoice_line_id = original_line.id
      WHERE reversal_line.reversal_id = NEW.id
        AND reversal_line.invoice_id = NEW.invoice_id
        AND reversal_line.branch_id = NEW.branch_id
    ) allocation
    WHERE allocation.gross_amount <> allocation.unit_price * allocation.quantity
      OR allocation.discount_amount <> ROUND(
        allocation.allocated_discount * (allocation.prior_quantity + allocation.quantity)
          / allocation.original_quantity, 2
      ) - ROUND(
        allocation.allocated_discount * allocation.prior_quantity / allocation.original_quantity, 2
      )
      OR allocation.tax_amount <> ROUND(
        allocation.allocated_tax * (allocation.prior_quantity + allocation.quantity)
          / allocation.original_quantity, 2
      ) - ROUND(
        allocation.allocated_tax * allocation.prior_quantity / allocation.original_quantity, 2
      )
      OR allocation.total <> allocation.gross_amount
        - allocation.discount_amount + allocation.tax_amount
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversal line allocation is invalid';
  END IF;
  IF EXISTS (
    SELECT 1 FROM `erp_invoice_lines` original_line
    LEFT JOIN (
      SELECT reversal_line.invoice_line_id, SUM(reversal_line.quantity) quantity
      FROM `erp_invoice_reversal_lines` reversal_line
      JOIN `erp_invoice_reversals` reversal ON reversal.id = reversal_line.reversal_id
      WHERE reversal.invoice_id = NEW.invoice_id
        AND (reversal.status = 'finalized' OR reversal.id = NEW.id)
      GROUP BY reversal_line.invoice_line_id
    ) reversed ON reversed.invoice_line_id = original_line.id
    WHERE original_line.invoice_id = NEW.invoice_id
      AND COALESCE(reversed.quantity, 0) > original_line.quantity
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice refunded quantities are inconsistent';
  END IF;
  IF EXISTS (
    SELECT 1 FROM `erp_invoice_reversal_payments` reversal_payment
    JOIN `erp_invoice_payments` payment ON payment.id = reversal_payment.invoice_payment_id
    WHERE reversal_payment.reversal_id = NEW.id
      AND payment.invoice_id <> NEW.invoice_id
  ) OR EXISTS (
    SELECT 1 FROM `erp_invoice_payments` original_payment
    LEFT JOIN (
      SELECT reversal_payment.invoice_payment_id, SUM(reversal_payment.amount) amount
      FROM `erp_invoice_reversal_payments` reversal_payment
      JOIN `erp_invoice_reversals` reversal ON reversal.id = reversal_payment.reversal_id
      WHERE reversal.invoice_id = NEW.invoice_id
        AND (reversal.status = 'finalized' OR reversal.id = NEW.id)
      GROUP BY reversal_payment.invoice_payment_id
    ) reversed ON reversed.invoice_payment_id = original_payment.id
    WHERE original_payment.invoice_id = NEW.invoice_id
      AND COALESCE(reversed.amount, 0.00) > original_payment.amount
  ) OR (SELECT COALESCE(SUM(reversal_payment.amount), 0.00)
    FROM `erp_invoice_reversal_payments` reversal_payment
    WHERE reversal_payment.reversal_id = NEW.id) <> NEW.total THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversed payments are inconsistent';
  END IF;
  IF EXISTS (
    SELECT original_line.product_id
    FROM `erp_invoice_reversal_lines` reversal_line
    JOIN `erp_invoice_lines` original_line ON original_line.id = reversal_line.invoice_line_id
    WHERE reversal_line.reversal_id = NEW.id AND original_line.item_type = 'product'
    GROUP BY original_line.product_id
    HAVING COALESCE((
      SELECT SUM(movement.quantity_delta) FROM `erp_stock_movements` movement
      WHERE movement.source_id = NEW.id
        AND movement.source_type = NEW.type
        AND movement.reason = NEW.type
        AND movement.product_id = original_line.product_id
        AND movement.branch_id = NEW.branch_id
    ), 0) <> SUM(reversal_line.quantity)
      OR EXISTS (
        SELECT 1 FROM `erp_stock_movements` movement
        WHERE movement.source_id = NEW.id AND movement.source_type = NEW.type
          AND movement.reason = NEW.type AND movement.product_id = original_line.product_id
          AND movement.branch_id = NEW.branch_id
          AND movement.acting_account_id <> NEW.acting_account_id
      )
      OR NOT EXISTS (SELECT 1 FROM `erp_product_stocks` stock
        WHERE stock.product_id = original_line.product_id AND stock.branch_id = NEW.branch_id)
      OR (SELECT stock.quantity FROM `erp_product_stocks` stock
        WHERE stock.product_id = original_line.product_id AND stock.branch_id = NEW.branch_id)
        <> (SELECT movement.balance_after FROM `erp_stock_movements` movement
          WHERE movement.source_id = NEW.id AND movement.source_type = NEW.type
            AND movement.reason = NEW.type AND movement.product_id = original_line.product_id
            AND movement.branch_id = NEW.branch_id
          ORDER BY movement.id DESC LIMIT 1)
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversal stock restoration is incomplete';
  END IF;
  IF EXISTS (
    SELECT reversal_line.id
    FROM `erp_invoice_reversal_lines` reversal_line
    JOIN `erp_invoice_lines` original_line ON original_line.id = reversal_line.invoice_line_id
    WHERE reversal_line.reversal_id = NEW.id AND original_line.item_type = 'service'
      AND (SELECT COALESCE(SUM(ledger.base_amount), 0.00)
        FROM `erp_commission_ledger_entries` ledger
        WHERE ledger.invoice_reversal_id = NEW.id
          AND ledger.invoice_line_id = reversal_line.invoice_line_id
          AND ledger.entry_type = 'reversal')
        <> original_line.unit_price * reversal_line.quantity
  ) OR EXISTS (
    SELECT ledger.id
    FROM `erp_commission_ledger_entries` ledger
    LEFT JOIN `erp_commission_ledger_entries` earned
      ON earned.id = ledger.reverses_entry_id
        AND earned.entry_type IN ('earned', 'reassignment_in')
    LEFT JOIN `erp_invoice_reversal_lines` reversal_line
      ON reversal_line.reversal_id = ledger.invoice_reversal_id
        AND reversal_line.invoice_line_id = ledger.invoice_line_id
    LEFT JOIN `erp_invoice_lines` original_line ON original_line.id = ledger.invoice_line_id
    LEFT JOIN `erp_service_queue_entries` ticket ON ticket.id = ledger.service_queue_entry_id
    WHERE ledger.invoice_reversal_id = NEW.id AND ledger.entry_type = 'reversal'
      AND (earned.id IS NULL OR reversal_line.id IS NULL OR original_line.id IS NULL
        OR ledger.invoice_id <> NEW.invoice_id
        OR ledger.invoice_id <> earned.invoice_id
        OR ledger.invoice_line_id <> earned.invoice_line_id
        OR ledger.employee_id <> earned.employee_id
        OR ledger.commission_rule_snapshot <> earned.commission_rule_snapshot
        OR ledger.commission_rate_snapshot <> earned.commission_rate_snapshot
        OR reversal_line.invoice_id <> NEW.invoice_id
        OR reversal_line.branch_id <> NEW.branch_id
        OR original_line.invoice_id <> NEW.invoice_id
        OR original_line.branch_id <> NEW.branch_id
        OR (ledger.service_queue_entry_id IS NULL AND (
          ledger.base_amount <> original_line.unit_price * reversal_line.quantity
          OR -ledger.amount <> ROUND(
            (COALESCE((SELECT SUM(prior.base_amount)
              FROM `erp_commission_ledger_entries` prior
              JOIN `erp_invoice_reversals` prior_reversal
                ON prior_reversal.id = prior.invoice_reversal_id
              WHERE prior.reverses_entry_id = ledger.reverses_entry_id
                AND prior.entry_type = 'reversal'
                AND prior_reversal.status = 'finalized'), 0.00) + ledger.base_amount)
              * earned.commission_rate_snapshot / 100, 2
          ) - ROUND(
            COALESCE((SELECT SUM(prior.base_amount)
              FROM `erp_commission_ledger_entries` prior
              JOIN `erp_invoice_reversals` prior_reversal
                ON prior_reversal.id = prior.invoice_reversal_id
              WHERE prior.reverses_entry_id = ledger.reverses_entry_id
                AND prior.entry_type = 'reversal'
                AND prior_reversal.status = 'finalized'), 0.00)
              * earned.commission_rate_snapshot / 100, 2
          )
        ))
        OR (ledger.service_queue_entry_id IS NOT NULL AND (
          ticket.id IS NULL OR ticket.invoice_line_id <> ledger.invoice_line_id
          OR ticket.invoice_id <> NEW.invoice_id
          OR ledger.base_amount <> original_line.unit_price
          OR -ledger.amount <> ROUND(
            original_line.unit_price * (SELECT COUNT(*)
              FROM `erp_service_queue_entries` earlier
              WHERE earlier.invoice_line_id = ticket.invoice_line_id
                AND earlier.queue_number <= ticket.queue_number)
              * earned.commission_rate_snapshot / 100, 2
          ) - ROUND(
            original_line.unit_price * ((SELECT COUNT(*)
              FROM `erp_service_queue_entries` earlier
              WHERE earlier.invoice_line_id = ticket.invoice_line_id
                AND earlier.queue_number <= ticket.queue_number) - 1)
              * earned.commission_rate_snapshot / 100, 2
          )
        ))
      )
  ) OR EXISTS (
    SELECT ledger.service_queue_entry_id
    FROM `erp_commission_ledger_entries` ledger
    JOIN `erp_invoice_reversals` reversal ON reversal.id = ledger.invoice_reversal_id
    WHERE ledger.invoice_id = NEW.invoice_id AND ledger.entry_type = 'reversal'
      AND ledger.service_queue_entry_id IS NOT NULL
      AND (reversal.status = 'finalized' OR reversal.id = NEW.id)
    GROUP BY ledger.service_queue_entry_id
    HAVING COUNT(*) > 1
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invoice reversal commission facts are incomplete';
  END IF;
END;
