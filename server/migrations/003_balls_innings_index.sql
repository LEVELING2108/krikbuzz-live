-- Loading one innings must stay fast however many matches the demo has played.
CREATE INDEX balls_innings_idx ON balls (match_id, innings, over);
