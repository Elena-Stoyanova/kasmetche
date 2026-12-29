-- A €1 or €2 coin inside a fortune: a donation the friend says they have sent.
ALTER TABLE gifts ADD COLUMN coin INTEGER NOT NULL DEFAULT 0;
