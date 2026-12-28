# Provoz na dropletu

Adresa je https://brigadnici-smeny.yourgames.cz. Aplikace běží jako služba `brigadnici-smeny` na `127.0.0.1:8790`. Ven ji s HTTPS vystavuje Cloudflare Tunnel, na dropletu kvůli ní není otevřený žádný port. Každá změna v `main` se do pár minut nasadí sama.

| Co | Kde |
| --- | --- |
| Aplikace | `/srv/brigadnici-smeny` |
| Nastavení a hesla | `/etc/brigadnici-smeny.env` |
| Databáze | `/var/lib/brigadnici-smeny/rozpis.sqlite` |
| Denní zálohy, posledních 30 | `/var/lib/brigadnici-smeny/zalohy/` |
| Zálohy před nasazením, posledních 10 | `/var/lib/brigadnici-smeny/zalohy-nasazeni/` |
| Log nasazení | `journalctl -u brigadnici-smeny-deploy` |
| Log | `journalctl -u brigadnici-smeny` |

## První instalace

Pro Ubuntu 24.04 s nainstalovaným `cloudflared`, příkazy spouštěj jako root. Každý blok vlož celý, při chybě se sám zastaví.

1. **Node.js a klíč ke GitHubu.**

   ```sh
   (
   set -e
   export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
   curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
   echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
   chmod 644 /usr/share/keyrings/nodesource.gpg /etc/apt/sources.list.d/nodesource.list
   apt-get update -q
   apt-get install -y nodejs
   mkdir -p -m 700 /root/.ssh
   [ -e /root/.ssh/brigadnici-smeny ] || ssh-keygen -q -t ed25519 -N "" -C "droplet brigadnici-smeny" -f /root/.ssh/brigadnici-smeny
   echo; echo "node $(node -v)"; echo "Klíč pro GitHub:"; cat /root/.ssh/brigadnici-smeny.pub
   )
   ```

   Vypsaný klíč vlož na GitHubu do **Settings → Deploy keys → Add deploy key**. Zápis nepovoluj, droplet jen čte.

2. **Aplikace.** Stáhne kód, spustí testy a připraví nastavení i s náhodným `SESSION_SECRET`.

   ```sh
   (
   set -e
   git clone -c core.sshCommand="ssh -i /root/.ssh/brigadnici-smeny -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" git@github.com:yourgamescz/brigadnici-smeny.git /srv/brigadnici-smeny
   cd /srv/brigadnici-smeny
   npm test >/dev/null
   npm run -s build
   id brigadnici >/dev/null 2>&1 || adduser --system --group --no-create-home brigadnici
   [ -e /etc/brigadnici-smeny.env ] || install -m 600 deploy/brigadnici-smeny.env.example /etc/brigadnici-smeny.env
   sed -i "s/^SESSION_SECRET=$/SESSION_SECRET=$(openssl rand -hex 32)/" /etc/brigadnici-smeny.env
   cp deploy/*.service deploy/*.timer /etc/systemd/system/
   systemctl daemon-reload
   echo "Připraveno: $(git log -1 --format='%h %s')"
   )
   ```

3. **E-maily.** Vyplň `SMTP_USER` a `SMTP_PASSWORD`, případně oprav region v `SMTP_HOST`. Kde je vzít, je níž v části E-maily. Hesla piš jen sem, neposílej je chatem ani e-mailem.

   ```sh
   nano /etc/brigadnici-smeny.env
   ```

4. **Spuštění.** Služba, zálohy a automatické nasazování.

   ```sh
   (
   set -e
   systemctl enable --now brigadnici-smeny brigadnici-smeny-backup.timer brigadnici-smeny-deploy.timer
   sleep 3
   curl -fsS -H "CF-Connecting-IP: 127.0.0.1" -o /dev/null http://127.0.0.1:8790/prihlaseni && echo "Aplikace běží"
   systemctl start brigadnici-smeny-backup && echo "Záloha funguje"
   )
   ```

   Když se něco zastaví, důvod ukáže `journalctl -u brigadnici-smeny -n 30`.

5. **První vedoucí.** Další už přidáš v aplikaci.

   ```sh
   cd /srv/brigadnici-smeny && sudo -u brigadnici node --disable-warning=ExperimentalWarning add-manager.mjs /var/lib/brigadnici-smeny/rozpis.sqlite E-MAIL "Jméno Příjmení"
   ```

6. **Zveřejnění.** V Cloudflare v DNS smaž záznam A `brigadnici-smeny`, tunel si založí vlastní. Potom v **Networking → Tunnels** vyber tunel a v **Routes → Add route → Published application** nastav `brigadnici-smeny.yourgames.cz` na `http://127.0.0.1:8790`. Použij stávající tunel, nový nezakládej: `cloudflared service install` na dropletu může rozbít ten, co běží. Když se záznam v DNS nevytvoří sám, přidej CNAME `brigadnici-smeny` na `ID-TUNELU.cfargotunnel.com` se zapnutou proxy.

7. V DigitalOceanu zapni u dropletu **Backups → Daily**. Zálohy databáze výše leží na stejném disku, před ztrátou celého dropletu nechrání.

8. Přihlas se na https://brigadnici-smeny.yourgames.cz jako vedoucí. Tím se ověří HTTPS, databáze i e-maily.

## Vedoucí

Vedoucí a manažeři (ti rozpis jen vidí) se přidávají a odebírají v aplikaci v záložce **Lidé**, část **Vedoucí a manažeři**. Svůj vlastní účet si nikdo změnit nemůže, aby nezůstal rozpis bez vedoucího. Když se vedoucí nedostane ke svému e-mailu, přidej nový příkazem z kroku 5. Když ten e-mail už v rozpisu je, dostane roli vedoucího.

## E-maily

Posílají se přes Amazon SES, odesílatel je `brigadnici-smeny@yourgames.cz`. DigitalOcean porty 25, 465 a 587 na dropletech [ve výchozím stavu blokuje](https://docs.digitalocean.com/support/why-is-smtp-blocked/), SES ale nabízí [i port 2587](https://docs.aws.amazon.com/ses/latest/dg/smtp-connect.html).

- V SES musí být ověřená doména `yourgames.cz` a účet nesmí být v režimu sandbox, jinak e-maily dojdou jen na ověřené adresy.
- Přihlašovací údaje vytvoříš v konzoli SES v **SMTP settings → Create SMTP credentials**. Vyber variantu přes IAM, ne Mail Manager: ten má [jen porty 25 a 587](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials-mail-manager.html), které droplet nepustí. [Běžné AWS klíče nefungují](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html) a údaje platí jen pro jeden region. Udělej je zvlášť pro tuhle aplikaci, ať je jde kdykoli zrušit.

Spojení z dropletu ověříš takhle:

```sh
timeout 5 bash -c '</dev/tcp/email-smtp.eu-west-1.amazonaws.com/2587' && echo jde || echo blokované
```

Když e-mail neodejde, důvod je v logu na řádku „přihlašovací kód se neodeslal“ nebo „e-mail se neodeslal“. Upozornění aplikace zkouší dva dny znovu a přežijí i restart, pak to vzdá a zapíše to do logu. Přihlašovací kód se znovu neposílá, člověk si řekne o nový. Kolik e-mailů zrovna čeká:

```sh
cd /srv/brigadnici-smeny && sudo -u brigadnici node --disable-warning=ExperimentalWarning -e 'const { DatabaseSync } = require("node:sqlite"); console.log(new DatabaseSync("/var/lib/brigadnici-smeny/rozpis.sqlite", { readOnly: true }).prepare("SELECT COUNT(*) AS ceka, MAX(attempts) AS pokusu FROM outbox").get())'
```

## Nová verze

Hotovou změnu slouč do `main` a spusť `npm run nasadit`. Zkontroluje migrace, spustí testy a pošle `main` na GitHub. Droplet se každé dvě minuty podívá na GitHub a novou verzi nasadí skriptem `deploy/update.sh`: udělá zálohu, stáhne kód, spustí testy a restartuje službu. GitHub k serveru přístup nemá.

- **Neprojdou testy:** běží dál původní verze.
- **Nová verze nenaběhne:** vrátí se původní. Když ale změnila databázi, musíš se vrátit ručně, viz níž.
- Verze, která neprošla, se už znovu nezkouší, čeká se na další změnu v `main`.

```sh
journalctl -u brigadnici-smeny-deploy -n 30 --no-pager   # co se nasadilo a proč něco neprošlo
/srv/brigadnici-smeny/deploy/update.sh                   # nasadit hned, nečekat
systemctl stop brigadnici-smeny-deploy.timer             # zastavit automatiku, zpátky ji zapne start
```

## Ochrana

- **Přihlášení:** kód platí 10 minut a snese 5 pokusů. Na jednu adresu jde poslat nejvýš jeden za minutu a 10 za den, z jedné sítě 60 za hodinu.
- **Zahlcení:** jedna síť smí poslat 1 200 požadavků za minutu, pak dostane minutu stopku. Velké útoky zastavuje Cloudflare ještě před dropletem.
- **Droplet:** aplikace poslouchá jen na `127.0.0.1` a zapisuje jen do svojí složky s daty.

Kdo smí psát do repozitáře, ten smí nasazovat. Všichni proto mají mít na GitHubu zapnuté dvoufázové ověření. Jestli je dobře zavřený i samotný droplet, ukáže tohle, nic to nemění:

```sh
sshd -T | grep -E '^(passwordauthentication|permitrootlogin) '; ss -tlnH | awk '{print $4}' | sort -u; systemctl is-active fail2ban unattended-upgrades
```

Dobře je `passwordauthentication no`, veřejně jen port 22 a `unattended-upgrades` `active`.

## Obnova ze zálohy

Změny po záloze se ztratí. Současnou databázi si nejdřív odlož.

```sh
systemctl stop brigadnici-smeny
cd /var/lib/brigadnici-smeny
mkdir -p odlozeno && mv rozpis.sqlite* odlozeno/
ls zalohy
install -o brigadnici -g brigadnici -m 600 zalohy/rozpis-DATUM.sqlite rozpis.sqlite
systemctl start brigadnici-smeny
```

Při návratu ke starší verzi aplikace přepni před spuštěním i kód: `cd /srv/brigadnici-smeny && git checkout VERZE && npm run build`. Automatika pak počká, dokud nespustíš `deploy/update.sh` ručně. Starší verze neumí databázi, kterou už upravila novější, použij proto zálohu ze složky `zalohy-nasazeni`.
