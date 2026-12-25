-- One AI summary per finished innings, written once from the innings' computed facts.
CREATE TABLE innings_summaries (
  match_id   text NOT NULL REFERENCES matches (id),
  innings    integer NOT NULL CHECK (innings >= 1),
  summary    text NOT NULL,
  highlights text[] NOT NULL CHECK (cardinality(highlights) = 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, innings)
);
