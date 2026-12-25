-- Bonus: wicket alerts. One row per browser that turned them on, for one match.
CREATE TABLE push_subscriptions (
  endpoint   text PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  match_id   text NOT NULL REFERENCES matches (id),
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  -- Alerts last a while, then stop by themselves: the demo match never ends.
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_match ON push_subscriptions (match_id, created_at);
