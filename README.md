# YourGames · Rozpis směn

Aplikace pro plánování směn brigádníků, schvalování žádostí, evidenci docházky a měsíční export hodin do Excelu.

## Sestavení a kontrola

Vyžaduje Node.js 24. Instalace externích balíčků není potřeba.

```sh
node test.mjs
node build.mjs
```

Test sestaví aplikaci a používá dočasnou databázi v paměti. E-maily zachytává lokálně. Výstup sestavení je v `dist/server/index.js`.

- `web/` obsahuje rozhraní brigádníka, vedoucího a přihlášení.
- `worker/` obsahuje API, plánování, oznámení, uzávěrku a export.
- `drizzle/` obsahuje SQL migrace.

## Nasazení

Aktuální backend očekává prostředí Cloudflare Workers, připojení k D1 a ověřenou identitu předávanou službou Sites. Pro samostatný hosting je potřeba dokončit přihlášení a konfiguraci pro cílové prostředí. Klíč Resend, provozní databáze a konfigurace konkrétního nasazení patří mimo Git.
