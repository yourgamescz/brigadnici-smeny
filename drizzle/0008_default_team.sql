-- Kdo ještě nemá vyplněno, jestli je holka, nebo kluk, je kluk. Změnit to jde v Lidech.
UPDATE members SET team = 'boys' WHERE team = '';
UPDATE registrations SET team = 'boys' WHERE team = '';
