# YourGames · Rozpis směn

Aplikace pro plánování směn brigádníků, schvalování žádostí, evidenci docházky a měsíční export hodin do Excelu.

## Sestavení a kontrola

Vyžaduje Node.js 24. Instalace externích balíčků není potřeba.

```sh
npm test
npm run build
```

Test sestaví aplikaci a používá dočasnou databázi v paměti. E-maily zachytává lokálně. Výstup sestavení je v `dist/server/index.js`.

- `web/` obsahuje rozhraní brigádníka, vedoucího a přihlášení.
- `worker/` obsahuje API, plánování, oznámení, uzávěrku a export.
- `drizzle/` obsahuje SQL migrace.
- `server.mjs`, `mail.mjs`, `backup.mjs` a `deploy/` jsou pro provoz na serveru.

## Lokální spuštění

```sh
npm run dev
```

Aplikace běží na http://localhost:8787, vedoucí se přihlašuje jako `vedouci@example.test`. Vlastní účet vedoucího přidáš přes `npm run vedouci -- <e-mail> "<Jméno>"`. Kódy a ostatní e-maily se vypisují do terminálu. Když chceš e-maily opravdu posílat, zkopíruj `.env.example` do `.env` a doplň heslo.

## Přihlášení a registrace

Přihlašuje se e-mailem a jednorázovým kódem. Relace patří ověřenému e-mailu, hlavičkám od hostingu aplikace nevěří. Vedoucí v záložce Lidé vytvoří registrační odkaz `/registrace/<token>`. Kdo ho má, může se zaregistrovat, přístup k rozpisu ale dostane až po schválení. Nový odkaz ten předchozí zneplatní.

## Nasazení

**Co je v `main` na GitHubu, to se do dvou minut samo nasadí na ostrý provoz.** Nasazuje se příkazem `npm run nasadit`, obyčejný push do `main` zastaví pojistka. Postup je v [AGENTS.md](AGENTS.md).

Aplikace běží na vlastním serveru s Node.js 24 a SQLite, spouští ji `server.mjs`. Instalaci, aktualizace, zálohy a obnovu popisuje [docs/PROVOZ.md](docs/PROVOZ.md), všechna nastavení [deploy/brigadnici-smeny.env.example](deploy/brigadnici-smeny.env.example).

Hesla, provozní databáze a vyplněné nastavení patří mimo Git.
