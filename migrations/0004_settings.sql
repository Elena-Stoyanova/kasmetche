-- Things the maker types on the private page (/coins), such as the bank details for donations.
CREATE TABLE IF NOT EXISTS settings (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL
);
