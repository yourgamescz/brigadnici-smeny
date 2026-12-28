-- Role "viewer" je manažer, který rozpis jen vidí. "manager" zůstává vedoucí.
-- Povolené hodnoty sloupce nejde změnit na místě, proto ho nahradí nový. Tabulka se nemaže, visí na ní sazby.
ALTER TABLE members ADD COLUMN access TEXT NOT NULL DEFAULT 'worker' CHECK (access IN ('worker', 'viewer', 'manager'));
UPDATE members SET access = role;
ALTER TABLE members DROP COLUMN role;
ALTER TABLE members RENAME COLUMN access TO role;
