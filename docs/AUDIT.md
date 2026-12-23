# Technický audit

Stav k 23. 12. 2026: commit `3f53638` a rozpracovaná větev `registrace-odkazem`.

## Závěr

Základ je použitelný a přepisovat od nuly ho není potřeba. Pravidla plánování jsou oddělená od databáze i obrazovek a mají testy. Vyměnit je potřeba **ukládání dat**, ideálně dřív, než v aplikaci budou ostrá data. Zbytek se dá zlepšovat postupně.

## Jak je aplikace postavená

```
prohlížeč (web/)  ──  každých 5 s se ptá na změny  ──►  worker/index.js      přihlášení, směrování
                                                          worker/schedule.js   načte rozpis, zavolá pravidla, uloží, pošle e-mail
                                                          worker/planning.js   pravidla směn
                                                          worker/months.js     výkaz a uzávěrka
                                                          worker/excel.js      export
                                                                 │
                                                          databáze D1 (SQLite): celý rozpis = 1 řádek s JSONem
```

- Čistý JavaScript bez frameworku a bez externích balíčků. `build.mjs` soubory jen spojí za sebe do `dist/server/index.js`.
- Server při každém požadavku načte celý rozpis, při změně ho celý zase uloží.

## Co je dobře

- **Pravidla jsou oddělená.** `change(plan, data, actor)` pracuje jen s daty v paměti a o databázi neví. Úložiště jde proto vyměnit bez zásahu do principů.
- **Testy** pokrývají celý životní cyklus směny, oprávnění, uzávěrku, e-maily i souběžné zápisy.
- **Souběžný zápis nic nepřepíše.** Druhý v pořadí dostane chybu, data se neztratí.
- **Bezpečnost:** texty od lidí se před vložením do stránky ošetřují, je nastavená CSP a kontroluje se původ požadavků. Brigádník nedostane cizí e-maily ani sazby.
- **Žádné závislosti**, takže není co aktualizovat.

## Hlavní problém: jeden velký JSON

Změřeno na simulovaném roce podle výchozí kapacity aplikace:

| Lidí | Směn za rok | Velikost řádku | Odpověď vedoucímu | Po kompresi |
| --- | --- | --- | --- | --- |
| 15 | 1 356 | 406 kB | 416 kB | 41 kB |
| 30 | 1 773 | 533 kB | 554 kB | 54 kB |
| 60 (trojnásobná kapacita) | 4 068 | 1 221 kB | 1 262 kB | 122 kB |

**Velikost letos nevadí.** Reálný rok zabere kolem půl megabajtu, i limit 2 MB na řádek v Cloudflare D1 by stačil. Skutečné potíže jsou jinde:

1. **Všechny zápisy kolidují.** Rozpis má jedno číslo verze pro všechny. Když 20 brigádníků pošle ve stejnou chvíli každý svou žádost, uloží se **1 a 19 dostane chybu**, i když spolu žádosti nesouvisí. Nejhorší to bude, když vedoucí napíše „zadejte si leden“.
2. **Cizí změna ruší rozdělanou práci.** Když brigádník píše důvod zrušení a někdo jiný mezitím cokoli uloží, odeslání se zablokuje a musí načíst změny. Při vyplňování časů se celá stránka překreslí, takže pole ztratí kurzor.
3. **Přenáší se pořád všechno.** Po každém uložení i každých 5 sekund jde vedoucímu celý rok. Jedna otevřená záložka je na konci roku asi 290 MB za hodinu, po kompresi 30 MB.
4. **Žádná historie ani dotazy.** Zápis přepíše celý řádek. Chybné uložení jde vrátit jen obnovou celé databáze ze zálohy.

## Další nálezy

| Priorita | Nález | Dopad |
| --- | --- | --- |
| Vysoká | Rok 2027 je napevno na 23 místech v 8 souborech | Na rok 2028 nepůjde bez zásahu do kódu nic naplánovat |
| Vysoká | Server loguje jen název chyby, bez popisu a místa | Problém v provozu nepůjde dohledat |
| Střední | Prohlížeč hlásí „Bez spojení“ i při chybě ve vlastním kódu (`sync()` v `web/app.js`) | Chyba programu vypadá jako výpadek internetu |
| Střední | Soubory nejsou moduly, všechno sdílí jeden globální prostor a záleží na pořadí spojení | Úprava na jednom místě může rozbít jiné |
| Střední | Některá pravidla jsou dvakrát, na serveru i v prohlížeči (kapacita, překryvy, konec směny) | Časem se rozejdou |
| Střední | Tři funkce mají kolem 150 řádků: `schedule`, `change`, `sync` | Hůř se čtou i mění |
| Střední | Styly jsou ve vrstvách: světlý vzhled, přes něj tmavý a přes něj efekty | Před UX úpravami vyčistit |
| Střední | E-mail se posílá jednou a neúspěch se neopakuje | Brigádník se o potvrzení směny nemusí dozvědět |
| Nízká | Testy jsou jeden soubor o 930 řádcích, bloky na sebe navazují | Nejde spustit jen část |
| Nízká | Není `package.json` ani automatické testy na GitHubu | Nic nehlídá, co se do repa pošle |
| Nízká | Brigádníkovi se rozpis při každém požadavku načítá z databáze dvakrát | Zbytečná práce, zmizí s novým úložištěm |

**Osobní údaje:** v rozpisu jsou jména, e-maily, sazby a důvody absencí, kde se může objevit i zdravotní stav. Je potřeba určit, jak dlouho se drží a jak se mažou.

**Provoz:** načtení rozpisu trvalo na vývojovém Macu 5 ms, výkon dropletu tedy nebude problém. Zálohy a aktualizace serveru si ale na dropletu musíme zajistit sami.

## Rozhodnutí

- Současná verze je funkční prototyp. **Principy a průběh zůstávají, technické řešení se může měnit.**
- Aplikace poběží na vlastním dropletu na DigitalOceanu, na subdoméně. Cloudflare ani hosting od ChatGPT se nepoužijí.
- Vedoucí je jeden. Evidence, kdo co schválil, proto není potřeba.
- Rok 2027 napevno se odstraní.
- Styly se vyčistí až nakonec, společně s UX.

## Postup

1. **Pojistky.** `package.json` s příkazy, testy na GitHubu při každém pushi, čitelné logování chyb.
2. **Úložiště a rok.** Nejdřív oddělit načtení a uložení rozpisu do jednoho souboru, bez změny chování. Potom místo JSONu tabulky: brigádníci, směny, dostupnost, žádosti o směny, žádosti o zrušení, ukončené směny, kapacita, uzávěrky, registrace. Kolize hlídat u konkrétního záznamu. Rok přestane být součástí kódu. Pravidla a testy zůstanou.
3. **Server pro droplet.** Samostatný server místo Cloudflare Workers, HTTPS přes reverzní proxy, automatický start, denní záloha databáze mimo droplet. Omezení počtu pokusů o přihlášení teď čte adresu z hlavičky `CF-Connecting-IP`, na dropletu ji musí nastavovat proxy.
4. **Přenos a kód.** Posílat jen zobrazený měsíc, moduly místo spojování souborů, společná pravidla jen jednou.
5. **Styly a UX.**

## Zdroje

- [Limity Cloudflare D1](https://developers.cloudflare.com/d1/platform/limits/)
