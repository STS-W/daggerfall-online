-- Existing livestock were scheduled 72 hours from skinning. Keep the original harvest time.
UPDATE home_crop_picks
SET ready_at = ready_at - 86400
WHERE (slot = 'stock' OR slot GLOB 'animal-*') AND ready_at > unixepoch();
