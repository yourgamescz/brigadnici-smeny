-- Hodiny, které nepatří k žádné směně. Připisuje je vedoucí a rovnou se počítají jako schválené.
CREATE TABLE extra_hours (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  worker TEXT NOT NULL,
  day TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  reason TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  revision INTEGER NOT NULL
) STRICT;
