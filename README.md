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

## Lokální spuštění

```sh
node dev.mjs
```

Aplikace běží na http://localhost:8787, vedoucí se přihlašuje jako `vedouci@example.test`. Kódy a ostatní e-maily se vypisují do terminálu, ven se nic neposílá.

## Přihlášení a registrace

Přihlašuje se e-mailem a jednorázovým kódem. Relace patří ověřenému e-mailu, hlavičkám od hostingu aplikace nevěří. Vedoucí ve Správě brigádníků vytvoří registrační odkaz `/registrace/<token>`. Kdo ho má, může se zaregistrovat, přístup k rozpisu ale dostane až po schválení. Nový odkaz ten předchozí zneplatní.

## Nasazení

Prototyp očekává prostředí Cloudflare Workers a připojení k D1. Cílem je vlastní server, viz [docs/AUDIT.md](docs/AUDIT.md). Před nasazením spusť migrace z `drizzle/`.

| Proměnná | Význam |
| --- | --- |
| `TEST_LOGIN_EMAIL` | E-mail vedoucího, chodí na něj upozornění |
| `ROSTER_SECONDARY_EMAIL` | E-mail druhého vedoucího (nepovinné) |
| `RESEND_API_KEY`, `RESEND_FROM` | Odesílání e-mailů z ověřené domény. Změna klíče všechny odhlásí |
| `APP_BASE_URL` | Adresa aplikace pro odkazy v e-mailech |
| `STAFF_LOGIN_ENABLED` | `yes` povolí přihlášení brigádníků |
| `SELF_REGISTRATION` | `yes` povolí registraci přes odkaz |

Klíč Resend, provozní databáze a konfigurace konkrétního nasazení patří mimo Git.
