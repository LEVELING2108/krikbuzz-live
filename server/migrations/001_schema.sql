CREATE TABLE users (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Stored in lower case so the unique key also catches Fan@x.com and fan@x.com.
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin'))
);

CREATE TABLE matches (
  id     text PRIMARY KEY,
  team_a text NOT NULL,
  team_b text NOT NULL,
  status text NOT NULL CHECK (status IN ('upcoming', 'live', 'completed'))
);

-- The primary key also serves replay: WHERE match_id = $1 AND seq > $2 ORDER BY seq.
CREATE TABLE balls (
  match_id   text NOT NULL REFERENCES matches (id),
  seq        integer NOT NULL CHECK (seq > 0),
  innings    integer NOT NULL CHECK (innings >= 1),
  over       integer NOT NULL CHECK (over >= 0),
  ball       integer NOT NULL CHECK (ball >= 0),
  batter     text NOT NULL,
  bowler     text NOT NULL,
  -- Everything the delivery adds to the team score, including the wide or no-ball run.
  runs       integer NOT NULL CHECK (runs >= 0),
  extra_type text NOT NULL DEFAULT 'none'
             CHECK (extra_type IN ('wide', 'no-ball', 'bye', 'leg-bye', 'none')),
  wicket     boolean NOT NULL DEFAULT false,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  CHECK (extra_type = 'none' OR runs >= 1)
);

-- One prediction per fan per over is enforced by the primary key.
-- points stays null until the over is scored.
CREATE TABLE predictions (
  user_id  integer NOT NULL REFERENCES users (id),
  match_id text NOT NULL REFERENCES matches (id),
  innings  integer NOT NULL CHECK (innings >= 1),
  over     integer NOT NULL CHECK (over >= 0),
  bucket   text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points   integer CHECK (points IN (0, 3, 10)),
  PRIMARY KEY (user_id, match_id, innings, over)
);

-- Scoring an over and building the leaderboard both start from the match.
CREATE INDEX predictions_match_over_idx ON predictions (match_id, innings, over);

CREATE TABLE chat_messages (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id),
  user_id    integer NOT NULL REFERENCES users (id),
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX chat_messages_match_idx ON chat_messages (match_id, id);
