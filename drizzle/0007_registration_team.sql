-- Holka, nebo kluk si nový člověk vybírá už při registraci. Prázdné zůstane jen u dřívějších žádostí.
ALTER TABLE registrations ADD COLUMN team TEXT NOT NULL DEFAULT '' CHECK (team IN ('', 'girls', 'boys'));
