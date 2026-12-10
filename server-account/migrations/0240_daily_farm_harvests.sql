CREATE TABLE farm_daily_harvests (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('crop','livestock')),
  day INTEGER NOT NULL,
  harvests INTEGER NOT NULL CHECK (harvests > 0),
  PRIMARY KEY (player, kind)
);
