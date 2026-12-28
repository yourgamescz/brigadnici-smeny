-- Od kdy je směna volná. Podle toho se brigádníkům posílá souhrn volných směn.
ALTER TABLE shifts ADD COLUMN offered_at INTEGER;
