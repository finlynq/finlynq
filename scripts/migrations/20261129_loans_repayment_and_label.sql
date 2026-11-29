-- Loans redesign (2026-11-29, GH #479). Rules: src/lib/loans/loan-shape.ts.
--
-- 1. `repayment`: how a loan is repaid, the one field (with the interest
--    method and payment settings) that decides how it works.
--      standard  payments bring it to 0 (every loan before this)
--      balloon   payments, then a lump sum at the end (`residual_value`), e.g.
--                a lease buyout; the old "lease" type
--    Backfill: a loan with a residual above 0, or typed "lease", is balloon.
--    Nothing is recalculated differently: the calculator already amortized to
--    the residual, whatever the type said.
--
-- 2. `payment_count`: the exact number of payments, when the user gives the
--    length in payments (e.g. 100 weekly payments). NULL = worked out from
--    `term_months` as before. Read through `loanScheduleExtras`.
--
-- 3. `type` becomes a free LABEL (display and grouping only). The old fixed
--    keys and the free text assistants were told to send are made readable
--    ("auto" → "Car loan", "student"/"student_loan" → "Student loan", ...),
--    the same map as `normalizeLoanLabel`. Labels people typed are left alone.
--
-- Budgets now treat EVERY loan-linked account as a debt payment when its role
-- is automatic (`automaticBudgetRole`); no data change needed for that.
-- Additive and idempotent.

ALTER TABLE loans ADD COLUMN IF NOT EXISTS repayment text NOT NULL DEFAULT 'standard';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS payment_count integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loans_repayment_check') THEN
    ALTER TABLE loans ADD CONSTRAINT loans_repayment_check CHECK (repayment IN ('standard', 'balloon'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loans_payment_count_check') THEN
    ALTER TABLE loans ADD CONSTRAINT loans_payment_count_check CHECK (payment_count IS NULL OR payment_count > 0);
  END IF;
END $$;

UPDATE loans SET repayment = 'balloon'
 WHERE repayment = 'standard' AND (COALESCE(residual_value, 0) > 0 OR lower(btrim(type)) = 'lease');

UPDATE loans SET type = CASE regexp_replace(lower(btrim(type)), '[\s_-]+', '', 'g')
    WHEN 'mortgage' THEN 'Mortgage'
    WHEN 'lease' THEN 'Lease'
    WHEN 'loan' THEN 'Loan'
    WHEN 'studentloan' THEN 'Student loan'
    WHEN 'student' THEN 'Student loan'
    WHEN 'auto' THEN 'Car loan'
    WHEN 'autoloan' THEN 'Car loan'
    WHEN 'car' THEN 'Car loan'
    WHEN 'carloan' THEN 'Car loan'
    WHEN 'personal' THEN 'Personal loan'
    WHEN 'personalloan' THEN 'Personal loan'
    WHEN 'financing' THEN 'Financing'
    WHEN 'creditcard' THEN 'Credit card'
    ELSE type END
 WHERE regexp_replace(lower(btrim(type)), '[\s_-]+', '', 'g') IN
   ('mortgage','lease','loan','studentloan','student','auto','autoloan','car','carloan','personal','personalloan','financing','creditcard')
   AND type <> CASE regexp_replace(lower(btrim(type)), '[\s_-]+', '', 'g')
    WHEN 'mortgage' THEN 'Mortgage' WHEN 'lease' THEN 'Lease' WHEN 'loan' THEN 'Loan'
    WHEN 'studentloan' THEN 'Student loan' WHEN 'student' THEN 'Student loan'
    WHEN 'auto' THEN 'Car loan' WHEN 'autoloan' THEN 'Car loan' WHEN 'car' THEN 'Car loan' WHEN 'carloan' THEN 'Car loan'
    WHEN 'personal' THEN 'Personal loan' WHEN 'personalloan' THEN 'Personal loan'
    WHEN 'financing' THEN 'Financing' WHEN 'creditcard' THEN 'Credit card' END;
