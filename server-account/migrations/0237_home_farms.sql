-- Plots belong to the parcel and follow an ownership transfer. A sale back to the bank deletes the home.
ALTER TABLE homes ADD COLUMN farm_plots TEXT NOT NULL DEFAULT '{}';
ALTER TABLE homes ADD COLUMN farm_write TEXT;
