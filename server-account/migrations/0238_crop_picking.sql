CREATE TABLE home_crop_picks (
  map_id INTEGER NOT NULL,
  building_key INTEGER NOT NULL,
  slot TEXT NOT NULL,
  plant INTEGER NOT NULL,
  ready_at INTEGER NOT NULL,
  PRIMARY KEY (map_id, building_key, slot, plant),
  FOREIGN KEY (map_id, building_key) REFERENCES homes(map_id, building_key) ON DELETE CASCADE
);
ALTER TABLE prof_tracks ADD COLUMN farm_xp_tenths INTEGER NOT NULL DEFAULT 0 CHECK (farm_xp_tenths BETWEEN 0 AND 9);
