-- What rises from the banica: 0 nothing, 1 light steam, 2 thick steam, 3 hearts, 4 stars.
ALTER TABLE banicas ADD COLUMN steam INTEGER NOT NULL DEFAULT 0;
