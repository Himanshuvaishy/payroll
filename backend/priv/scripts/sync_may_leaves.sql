-- Sync May 2026 leaves from Divya's PDF into leave_requests.
-- Idempotent — each insert skipped if a leave already covers the date.
-- Reason text matches the PDF exactly. lop_days=0 (no salary impact).
--
-- Run via:
--   PGPASSWORD=... psql ... -f sync_may_leaves.sql

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_company_id BIGINT;
  v_cl_id BIGINT;
  v_count INT := 0;
  v_row RECORD;
BEGIN
  SELECT id INTO v_company_id FROM companies WHERE slug = 'the-salad-house';
  SELECT id INTO v_cl_id FROM leave_types
    WHERE company_id = v_company_id AND code = 'CL' LIMIT 1;

  IF v_cl_id IS NULL THEN
    RAISE EXCEPTION 'No CL leave type for The Salad House';
  END IF;

  -- (employee_name, single_day_or_start_date, end_date, days, reason)
  FOR v_row IN
    SELECT *
    FROM (VALUES
      -- Multi-day continuous leaves (we expand them into one row covering
      -- the whole range; idempotent check uses exact start+end match).
      ('Nandani Thapa',       DATE '2026-04-29', DATE '2026-05-09', 11.0, 'Hometown visit'),
      ('Dilbar Islam',        DATE '2026-04-06', DATE '2026-05-03', 29.0, 'Bengal voting'),
      ('Barjan',              DATE '2026-04-18', DATE '2026-05-07', 20.0, 'Hometown visit'),

      -- Single-day leaves missing in DB per the PDF
      ('Himanshu',            DATE '2026-05-04', DATE '2026-05-04',  1.0, 'Leave'),
      ('Himanshu',            DATE '2026-05-09', DATE '2026-05-09',  1.0, 'Leave'),
      ('Anubhav',             DATE '2026-05-06', DATE '2026-05-06',  1.0, 'Leave'),
      ('Atul',                DATE '2026-05-07', DATE '2026-05-07',  1.0, 'Leave'),
      ('Atul',                DATE '2026-05-12', DATE '2026-05-12',  1.0, 'Leave'),
      ('Hanif',               DATE '2026-05-13', DATE '2026-05-13',  1.0, 'Leave'),
      ('Kritika',             DATE '2026-05-14', DATE '2026-05-14',  1.0, 'Leave'),

      -- April entries from the PDF that might also be missing
      ('Om',                  DATE '2026-04-29', DATE '2026-04-29',  1.0, 'Eye infection'),
      ('Chirag',              DATE '2026-04-23', DATE '2026-04-23',  1.0, 'Leave')
    ) AS t(name, start_d, end_d, days, reason)
  LOOP
    INSERT INTO leave_requests
      (employee_id, leave_type_id, start_date, end_date, days, lop_days,
       status, reason, inserted_at, updated_at)
    SELECT e.id, v_cl_id, v_row.start_d, v_row.end_d, v_row.days, 0,
           'approved', v_row.reason, NOW(), NOW()
    FROM employees e
    JOIN users u ON u.id = e.user_id
    WHERE e.company_id = v_company_id
      AND e.status = 'active'
      AND u.name = v_row.name
      AND NOT EXISTS (
        -- Skip if any existing leave covers ANY day in the new range.
        SELECT 1 FROM leave_requests lr
        WHERE lr.employee_id = e.id
          AND lr.status IN ('approved', 'pending')
          AND lr.start_date <= v_row.end_d
          AND lr.end_date   >= v_row.start_d
      );

    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count > 0 THEN
      RAISE NOTICE 'inserted: % % → % (% days) — %',
        v_row.name, v_row.start_d, v_row.end_d, v_row.days, v_row.reason;
    ELSE
      RAISE NOTICE 'skipped (already covered): % % → %',
        v_row.name, v_row.start_d, v_row.end_d;
    END IF;
  END LOOP;
END $$;

-- Final report
SELECT u.name, lr.start_date, lr.end_date, lr.days, lr.reason
FROM leave_requests lr
JOIN employees e ON e.id = lr.employee_id
JOIN users u ON u.id = e.user_id
JOIN companies c ON c.id = e.company_id
WHERE c.slug = 'the-salad-house'
  AND lr.start_date >= DATE '2026-04-01'
  AND lr.status IN ('approved', 'pending')
ORDER BY u.name, lr.start_date;
