-- Milestone 3: Idempotent RabbitMQ event tracking and duplicate-safe reminder notifications

CREATE TABLE IF NOT EXISTS processed_events (
  event_id TEXT PRIMARY KEY,
  routing_key TEXT NOT NULL,
  consumer_name TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS dedup_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedup_key
  ON notifications(dedup_key)
  WHERE dedup_key IS NOT NULL;
