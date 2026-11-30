-- Migration 007: retain provider event ordering for subscription lifecycle updates.
-- Prevent delayed/out-of-order webhooks from reverting a newer subscription state.
BEGIN;
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS provider_event_at timestamptz;
COMMIT;
