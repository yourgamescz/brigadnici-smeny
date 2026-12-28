# AGENTS.md

Pokyny pro AI agenty i lidi, kteří na projektu pracují. Pracovní verze, upravuj ji společně s kódem.

## O co jde

Plánování směn brigádníků YourGames: žádost o směnu → potvrzení vedoucím → docházka → schválení hodin → uzávěrka měsíce a Excel pro účetní. Role jsou tři: vedoucí, brigádník a manažer, který rozpis jen vidí.

**Principy plánování jsou dané a odladěné.** Neměň, kdo co smí, kdy vzniká směna ani jak se schvalují hodiny, pokud to není výslovně zadané.

Technické řešení je naopak prototyp a postupně se mění. Běží na vlastním dropletu na DigitalOceanu, https://brigadnici-smeny.yourgames.cz. Rozhodnutí a pořadí kroků jsou v [docs/AUDIT.md](docs/AUDIT.md).

## Příkazy

Vyžaduje Node.js 24. Balíčky se neinstalují.

```sh
npm test         # sestaví aplikaci a spustí všechny testy
npm run dev      # http://localhost:8787, v nové databázi je vedoucí vedouci@example.test
npm run vedouci -- <e-mail> "<Jméno>"   # přidá dalšího vedoucího do lokální databáze
```

- Přihlašovací kódy a e-maily se lokálně vypisují do terminálu. Když je v `.env` heslo ke schránce (vzor je `.env.example`), opravdu se posílají, kromě adres `@example.test` a podobných.
- Aplikace se sestavuje při startu. Po změně kódu server restartuj.
- `PORT=8788 npm run dev` spustí druhé okno nad stejnou databází, třeba pro brigádníka.
- Lokální data jsou v `dev.sqlite`, Git je ignoruje.

## Kde co je

| Soubor | Obsah |
| --- | --- |
| `worker/index.js` | směrování, přihlášení kódem, relace, registrační odkaz |
| `worker/schedule.js` | průběh požadavku: oprávnění k akcím, kolize, uložení, spuštění e-mailů |
| `worker/storage.js` | jediné místo, které čte a zapisuje rozpis v databázi |
| `worker/rehearsal.js` | zkouška registrace pro vedoucího, rozpisu se nedotkne |
| `worker/planning.js` | pravidla směn, kapacita, brigádníci, co která role vidí |
| `worker/months.js` | měsíční výkaz a uzávěrka |
| `worker/notifications.js`, `worker/message.js`, `worker/excel.js` | komu a kdy přijde e-mail, vzhled e-mailů, export |
| `web/shared.js`, `web/manager.js`, `web/worker.js`, `web/app.js` | společné funkce, pohled vedoucího, pohled brigádníka, ovládání a ukládání |
| `web/login.js` | přihlášení i registrace |
| `web/header.html`, `web/account.js` | horní lišta na všech stránkách: kdo je přihlášený, jeho nabídka a odhlášení |
| `web/style.css`, `web/fonts/` | vzhled a písmo Barlow (licence OFL je u něj) |
| `web/manifest.webmanifest`, `web/ikona-*.png` | ikona pro plochu telefonu. Otevírá se v prohlížeči, protože samostatná aplikace by na iPhonu chtěla vlastní přihlášení |
| `server.mjs`, `config.mjs`, `http.mjs` | provozní server a jeho nastavení |
| `add-manager.mjs` | přidání vedoucího z příkazové řádky |
| `mail.mjs` | odesílání e-mailů přes SMTP nebo Resend |
| `backup.mjs`, `deploy/` | zálohy a soubory pro droplet, návod je v [docs/PROVOZ.md](docs/PROVOZ.md) |
| `db.mjs`, `drizzle/` | otevření databáze a SQL migrace, spouštějí se podle názvu |

## Na co si dát pozor

- **Soubory nejsou moduly.** `build.mjs` je spojí za sebe, takže sdílejí jeden globální prostor. Nepoužívej `import` a `export`, názvy musí být v rámci `worker/` a v rámci `web/` jedinečné. Nový soubor přidej do `build.mjs`.
- **Rozpis je v tabulkách, pravidla pracují s objektem `plan`.** `loadPlan()` ho načte, pravidla ho změní v paměti a `savePlan()` zapíše jen záznamy, které se liší. Každá změna musí jít přes `schedule()`, jinak obejde kontrolu kolizí a zámek uzavřených měsíců.
- **Místa a činnosti.** Kapacita je počet lidí na den a každý potvrzený člověk zabere jedno místo, ať dělá cokoli. Brigádník žádá jen o den a čas. Činnost určuje vedoucí při potvrzení a u volné směny se brigádníkovi neposílá.
- **Kapacita dne** je jeho vlastní, jinak podle týdne. Změna týdne platí ode dneška, proběhlé dny si nesou to, co platilo (`weekPair()` na serveru, `coverage()` v prohlížeči).
- **Nový údaj** potřebuje sloupec v nové migraci a řádek v `toRow` i `fromRow` ve `worker/storage.js`. Bez toho se bez varování neuloží.
- **Mezi načtením a uložením nesmí být `await`**, drží se transakce. E-maily posílej až přes `notify`.
- **Kolize se hlásí u záznamu**, ne u celého rozpisu. Když akce pracuje s dalším záznamem, přidej jeho id do `outdated()`.
- **Nová akce** potřebuje zápis do `workerActions` nebo `managerActions`, pravidlo a hlášku v `web/app.js`. Když něco ruší nebo maže, patří k ní i otázka v `questions`.
- **O oprávněních rozhoduje server.** Kontrola v prohlížeči je jen pro pohodlí. Kapacita, překryvy a konec směny jsou na obou stranách, měň je společně.
- **`project()` určuje, co vidí brigádník.** Nesmí se tam dostat cizí e-maily, sazby, důvody absencí ani registrační odkaz.
- **Texty od lidí** vkládej do HTML vždy přes `escapeText()`.
- **Časy** jsou minuty od půlnoci, dny text `RRRR-MM-DD`, čas se počítá v pásmu Europe/Prague.
- **Rok nepatří do kódu.** Plánovat jde od `first_day` v tabulce `settings` do konce roku, od listopadu do konce příštího. Na serveru to hlídá `plannable()`, prohlížeč dostává `firstDay` a `lastDay`.
- **Vzhled e-mailů** skládá `messageHtml()` z popisu zprávy (nadpis, směny, podrobnosti, tlačítko), ze stejného popisu vzniká i textová verze. Nový e-mail proto jen popiš, HTML do něj nepiš. Barvy jsou v souboru přímo, pošta proměnné neumí. Když změníš barvu v rozpisu, změň ji i tam.
- **E-maily** posílej přes `env.sendMail()`. Při neúspěchu vyhodí chybu, uloženou změnu to nesmí zrušit.
- **Vypnuté e-maily** má každý u sebe v `muted`. Příjemce vybírej jen přes `toManagers()` a `toWorker()`. Co jde vypnout, říká `optionalNotices` ve `worker/notifications.js` a texty k tomu jsou v `noticeTexts` ve `web/shared.js`, měň je společně. Vypnout nejde přihlašovací kód, schválení registrace ani směna, kterou vedoucí zapsal, změnil nebo zrušil. Výsledek `off` znamená, že e-mail nikdo nechce, chyba to není.
- **Nové nastavení** přidej do `config.mjs`, `deploy/brigadnici-smeny.env.example` a `dev.mjs`.
- **Chyby na serveru** zapisuj přes `logError()`. Do logu nepatří e-maily, jména, kódy ani registrační odkaz.
- **Volná směna** má v `offeredAt`, od kdy je volná. `announceOffers()` pošle brigádníkům jeden souhrn, až 10 minut žádná nová nepřibude, a jen těm, kdo o ni můžou požádat. Spouští ho `tick()` každou minutu ze `server.mjs`. Do příštího souhrnu se pamatuje jen čas v `settings`, směny se tím nemění.
- **Hlásit se jde** na zbytek tohohle měsíce a dva celé další, říká to `lastOpenMonth()`. Prohlížeč dostává `openUntil`. Vedoucího to neomezuje.
- **Nový měsíc** oznámí brigádníkům `announceMonth()` prvního po deváté ráno. Co už se oznámilo, drží `month_announced` v `settings`.
- **Hodiny mimo směny** jsou v tabulce `extra_hours` (`extras` v kódu). Připisuje je jen vedoucí, rovnou jsou schválené a do kapacity se nepočítají. Kde sčítáš odpracované hodiny, přičti i je, v prohlížeči přes `extraMinutes()`.
- **Směnu rovnou člověku** zapisuje akce `assign`. Směna, která už skončila, dostane i docházku a čeká na schválení. E-mail o zapsané směně vypnout nejde, protože o ni člověk nežádal.
- **Uzavřít měsíc** jde až od jeho posledního dne, hlídá to server i prohlížeč.
- **Každý `<script>` v HTML** musí začínat `data-cfasync="false"`, jinak ho Cloudflare spustí až po načtení stránky.
- **Hotovou migraci neupravuj**, přidej novou.
- **Každý má jeden pohled podle role.** Vedoucí se na obrazovku brigádníka nepřepne. Na vyzkoušení si založ brigádníka s vlastním e-mailem a přihlas se za něj v jiném prohlížeči nebo na druhém portu.

## Přihlášení a registrace

- Role je u člověka v tabulce `members`: `manager` (vedoucí), `worker` (brigádník), nebo `viewer` (manažer). Pozor, `manager` není manažer.
- Manažer vidí jen kalendář: kdo kdy přijde, činnost, kapacitu a volné směny. Co dostane, vyjmenovává `projectOverview()`, žádnou akci povolenou nemá a upozornění mu nechodí. Nepatří k němu e-maily, sazby, docházka, důvody ani žádosti. Do nastavení serveru e-maily vedoucích nepatří.
- Svoji roli, přihlašovací e-mail ani účet si vedoucí sám změnit nemůže, aby rozpis nezůstal bez vedoucího.
- Přihlašuje se jen e-mailem a jednorázovým kódem. Hlavičkám od hostingu se nevěří.
- Brigádník je vždy holka, nebo kluk (`team` v databázi, `group` v kódu). Vybírá si to při registraci, u ručně přidaného to vyplní vedoucí. Když to nikdo nevyplní, je to kluk.
- Nový brigádník přichází přes `/registrace/<token>`. Přístup k rozpisu dostane až po schválení vedoucím.
- Přihlášení platí měsíc od poslední návštěvy, prodlužuje ho `stayIn()`.
- Kdo je přihlášený, vrací `/api/account`, každému jen jeho vlastní jméno a e-mail. Odhlášení (`/api/logout`) ukončí jen to jedno zařízení.
- Schválený e-mail se přes registraci normálně přihlásí. Neznámému e-mailu přihlášení řekne, ať požádá o registrační odkaz.

## Texty a UX

- Česky, tykat, krátké věty. Hláška má říct, co se stalo a co má člověk udělat.
- Brigádník používá hlavně mobil. Každou obrazovku zkontroluj na šířce 375 px i na počítači.
- Každá role má svoje záložky, na mobilu dole, na počítači v liště. Každá věc patří jen do jedné z nich, podrobnosti se rozbalují až klepnutím.
  - Brigádník: Moje směny (co ho čeká a co má udělat), Přidat směny (dny, pak čas) a Hodiny. Jen Volné směny jsou schválně v prvních dvou, aby si jich všiml každý.
  - Manažer: jen Kalendář bez tlačítek, proto žádné záložky nemá. V kódu to hlídá `onlyLooks()`.
  - Vedoucí: Přehled (příštích 7 dní a všechno, co čeká na rozhodnutí, rovnou s tlačítky), Kalendář (měsíc a vybraný den), Hodiny (hodiny mimo směny, uzávěrka ve třech krocích a výkaz) a Lidé.
- Můj profil se otevírá z nabídky pod jménem a záložku nemá. Každý si v něm vypne e-maily, které nechce. Manažer ho nemá, žádné mu nechodí.
- Seznamy a bloky skládej ze `section()`, `line()`, `fold()` a `duo()` ve `web/shared.js`. Co má `keep()`, zůstane po překreslení otevřené. Tlačítko mezi řádky `fold()` má třídu `fold-action`, aby vypadalo stejně.
- Všechno začíná u levého okraje, i přihlášení, registrace a prázdné stavy. Na střed je jen text na tlačítku a číslo v malém políčku.
- Počet, který na člověka čeká, dej do zkoseného štítku (`todo()`, v `section()` volba `waiting`). Počet pro informaci je obyčejné šedé číslo (`count()`).
- Stav u záznamu piš jen tehdy, když se liší od toho, co říká nadpis. Běžná potvrzená směna ani docházka podle plánu žádný komentář nemají.
- Otevřený záznam má tmavší pás přes celou šířku bloku, aby bylo vidět, co k němu patří.
- Barvy ber z proměnných na začátku `web/style.css`, vycházejí z firemní šedé do modra `#2A2F33` a zelené `#95D630`. Nový vzhled přepiš na místě, nepřidávej další vrstvu na konec souboru.
- Zelená je potvrzené, moje a hlavní tlačítko, oranžová chce pozornost, modrá čeká na někoho dalšího, červená je zrušené a mazání. Holky a kluky odlišuje jen zkosená značka za jménem.
- Každá činnost má svoji barvu i ikonu: balení zelenou, štítky tyrkysovou a vratky fialovou. Ikona se obarví sama v `icon()`.
- Člověk se všude píše stejně: ikona činnosti, jméno, značka holka/kluk. Skládá to `nameTag()`, u směny rovnou `shiftName()`. Kde činnost ještě není daná (žádosti, seznam lidí), je jen jméno a značka. Nadpisy podle činností nedělej, lidi se stejnou činností řadí k sobě `byDuty()` a počty ukazuje `dutyCounts()`.
- Rámeček dej jen tomu, co má něco říct (pole formuláře, vybraný den, nejbližší směna, chybějící docházka nebo lidé). Plochy odděluje odstín šedé.
- Stav ukazuje barva textu, ikona nebo rámeček, ne zabarvená plocha. Na tmavém pozadí vypadá špatně. Výjimkou jsou hlavní tlačítko, vybrané položky a dnešek.
- Obsazenost, hodiny a limity ukazují zkosené dílky z `places()` a `share()`, sklon mají z loga. Číslo je vždycky vedle nich.
- Ikony jsou v `iconPaths` ve `web/shared.js` a vkládá je `icon()`. Ikona doplňuje text. Sama může stát jen tam, kde má popis pro čtečky nebo legendu.
- Text je Barlow 400, nadpisy a důležité věci 600. Kurzíva 800 je jen na názvu v liště, jiné řezy v projektu nejsou.
- Ptej se přes `ask()`, ne přes `confirm()`. Tlačítko v otázce říká, co udělá.
- Výsledek akce ukazuje `message()` nad stránkou, aby se obsah neposunul. Chyba zůstane, ostatní po chvíli zmizí.
- `#sync` v liště píše jen to, co se zrovna děje nebo nepovedlo. Když je vše uložené, je prázdný.

## Než změnu odevzdáš

1. `npm test` musí projít, na GitHubu běží u každého pull requestu. Ke změně pravidla nebo oprávnění přidej test.
2. Změnu v rozhraní vyzkoušej v prohlížeči v obou rolích.
3. Pracuj ve větvi a posílej malé změny. `main` je produkce: co do ní pošleš, to se do pár minut samo nasadí na ostrý provoz. Klíče, databáze a `.env` do Gitu nepatří.
