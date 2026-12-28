-- E-maily, které si člověk v profilu vypnul, oddělené mezerou. Prázdné znamená, že chodí všechny.
ALTER TABLE members ADD COLUMN muted TEXT NOT NULL DEFAULT '';
