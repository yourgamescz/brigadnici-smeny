-- Kapacita podle týdenního plánu, která platila v proběhlé dny. Zapíše se, když se plán změní, aby se změna netýkala minulosti.
CREATE TABLE capacity_past (
  day TEXT PRIMARY KEY,
  girls INTEGER NOT NULL,
  boys INTEGER NOT NULL
) STRICT;
