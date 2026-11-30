-- Migration 008: idempotent subscription transactional email history.
CREATE TABLE IF NOT EXISTS subscription_email_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  subscription_id uuid NULL REFERENCES subscriptions(id) ON DELETE SET NULL,
  dispatch_id uuid NULL REFERENCES dispatches(id) ON DELETE SET NULL,
  customer_id uuid NULL REFERENCES customers(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  recipient_email text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  resend_email_id text NULL,
  error text NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_email_events_created_idx ON subscription_email_events(created_at DESC);
CREATE INDEX IF NOT EXISTS subscription_email_events_subscription_idx ON subscription_email_events(subscription_id, created_at DESC);
CREATE INDEX IF NOT EXISTS subscription_email_events_dispatch_idx ON subscription_email_events(dispatch_id, created_at DESC);
