-- Vedoucí je člověk v databázi s rolí, ne adresa v nastavení serveru.
ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('worker', 'manager'));
