-- Migration 006: seed the six published subscription plans.
-- Safe to re-run; plan version 1 is the immutable checkout contract.
BEGIN;
INSERT INTO subscription_plans
  (code, format, cadence_months, issues_per_period, amount_paise, currency, version, display_name, active)
VALUES
  ('regular_monthly',   'regular', 1,  1,  44900, 'INR', 1, 'Regular · Monthly',   true),
  ('regular_quarterly', 'regular', 3,  3, 120000, 'INR', 1, 'Regular · Quarterly', true),
  ('regular_annual',    'regular', 12,12, 450000, 'INR', 1, 'Regular · Annual',    true),
  ('pocket_monthly',    'pocket',  1,  1,  29900, 'INR', 1, 'Pocket · Monthly',    true),
  ('pocket_quarterly',  'pocket',  3,  3,  79800, 'INR', 1, 'Pocket · Quarterly',  true),
  ('pocket_annual',     'pocket',  12,12, 300000, 'INR', 1, 'Pocket · Annual',     true)
ON CONFLICT (code) DO UPDATE SET
  format = EXCLUDED.format,
  cadence_months = EXCLUDED.cadence_months,
  issues_per_period = EXCLUDED.issues_per_period,
  amount_paise = EXCLUDED.amount_paise,
  currency = EXCLUDED.currency,
  display_name = EXCLUDED.display_name,
  active = EXCLUDED.active
WHERE subscription_plans.version = 1;
COMMIT;
