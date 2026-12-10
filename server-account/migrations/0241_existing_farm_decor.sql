-- Keep previously accepted field furniture readable and movable after deed boundaries shrink.
-- Moving the piece rewrites its placement without this mark and checks the current deed.
UPDATE home_decor
SET place = json_set(place, '$.legacyFarmYard', 1)
WHERE yard = 1 AND json_valid(place)
  AND max(abs(json_extract(place, '$.pos[0]')), abs(json_extract(place, '$.pos[2]'))) > 48;
