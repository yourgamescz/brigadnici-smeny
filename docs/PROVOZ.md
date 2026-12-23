# Provoz na dropletu

Adresa je https://brigadnici-smeny.yourgames.cz. Aplikace běží jako služba `brigadnici-smeny` na `127.0.0.1:8790`. Ven ji s HTTPS vystavuje Caddy. Nasazuje se z větve `main`.

| Co | Kde |
| --- | --- |
| Aplikace | `/srv/brigadnici-smeny` |
| Nastavení a hesla | `/etc/brigadnici-smeny.env` |
| Databáze | `/var/lib/brigadnici-smeny/rozpis.sqlite` |
| Denní zálohy, posledních 30 | `/var/lib/brigadnici-smeny/zalohy/` |
| Log | `journalctl -u brigadnici-smeny` |

## První instalace

Pro Ubuntu 24.04, příkazy spouštěj jako root. Každý blok vlož celý, při chybě se sám zastaví.

1. **DNS.** Záznam A pro `brigadnici-smeny` s adresou dropletu. V Cloudflare musí mít šedý mráček (DNS only). Přes oranžový by aplikace viděla místo návštěvníků adresy Cloudflare a omezení pokusů o přihlášení by blokovalo všechny najednou.

2. **Programy a klíč ke GitHubu.**

   ```sh
   (
   set -e
   export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
   curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
   echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
   curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
   chmod 644 /usr/share/keyrings/nodesource.gpg /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
   apt-get update -q
   apt-get install -y nodejs caddy
   mkdir -p -m 700 /root/.ssh
   [ -e /root/.ssh/brigadnici-smeny ] || ssh-keygen -q -t ed25519 -N "" -C "droplet brigadnici-smeny" -f /root/.ssh/brigadnici-smeny
   echo; echo "node $(node -v), caddy $(caddy version)"; echo "Klíč pro GitHub:"; cat /root/.ssh/brigadnici-smeny.pub
   )
   ```

   Vypsaný klíč vlož na GitHubu do **Settings → Deploy keys → Add deploy key**. Zápis nepovoluj, droplet jen čte.

3. **Aplikace.** Stáhne kód, spustí testy a připraví nastavení i s náhodným `SESSION_SECRET`.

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

4. **Klíč k e-mailům.** Vyplň `RESEND_API_KEY`. Hesla a klíče piš jen sem, neposílej je chatem ani e-mailem.

   ```sh
   nano /etc/brigadnici-smeny.env
   ```

5. **Spuštění.** Služba, zálohy, Caddy a otevření portů 80 a 443.

   ```sh
   (
   set -e
   cd /srv/brigadnici-smeny
   systemctl enable --now brigadnici-smeny brigadnici-smeny-backup.timer
   sleep 3
   curl -fsS -H "X-Real-IP: 127.0.0.1" -o /dev/null http://127.0.0.1:8790/prihlaseni && echo "Aplikace běží"
   systemctl start brigadnici-smeny-backup && echo "Záloha funguje"
   cp deploy/Caddyfile /etc/caddy/Caddyfile
   systemctl reload caddy
   ufw allow 80/tcp
   ufw allow 443/tcp
   )
   ```

   Když se něco zastaví, důvod ukáže `journalctl -u brigadnici-smeny -n 30`.

6. **První vedoucí.** Další už přidáš v aplikaci.

   ```sh
   cd /srv/brigadnici-smeny && sudo -u brigadnici node --disable-warning=ExperimentalWarning add-manager.mjs /var/lib/brigadnici-smeny/rozpis.sqlite E-MAIL "Jméno Příjmení"
   ```

7. V DigitalOceanu zapni u dropletu **Backups → Daily**. Zálohy databáze výše leží na stejném disku, před ztrátou celého dropletu nechrání.

8. Přihlas se na https://brigadnici-smeny.yourgames.cz jako vedoucí. Tím se ověří HTTPS, databáze i e-maily.

## Vedoucí

Vedoucí se přidávají a odebírají v aplikaci v části **Vedoucí**. Svůj vlastní účet si nikdo změnit nemůže, aby nezůstal rozpis bez vedoucího. Když se vedoucí nedostane ke svému e-mailu, přidej nový příkazem z kroku 6. Když ten e-mail už v rozpisu je, dostane roli vedoucího.

## E-maily

Odesílatel je `brigadnici-smeny@yourgames.cz`, schránka je u Seznamu. DigitalOcean porty 25, 465 a 587 na dropletech [ve výchozím stavu blokuje](https://docs.digitalocean.com/support/why-is-smtp-blocked/) a Seznam jiný port nenabízí. Z dropletu se proto posílá přes Resend:

1. V Resendu přidej doménu `yourgames.cz` a do DNS vlož [záznamy, které vypíše](https://resend.com/docs/knowledge-base/cloudflare). Jsou na jménech `send` a `resend._domainkey`, stávající záznamy pro poštu neměň.
2. Vytvoř klíč jen s právem odesílat a vlož ho do `RESEND_API_KEY`.

Kdyby podpora DigitalOceanu porty odblokovala, stačí `RESEND_API_KEY` vymazat, vyplnit `SMTP_PASSWORD` a službu restartovat. Spojení ověříš takhle:

```sh
timeout 5 bash -c '</dev/tcp/smtp.seznam.cz/465' && echo jde || echo blokované
```

Když e-mail neodejde, důvod je v logu na řádku „přihlašovací kód se neodeslal“ nebo „e-mail se neodeslal“.

## Nová verze

```sh
/srv/brigadnici-smeny/deploy/update.sh
```

Skript udělá zálohu, stáhne `main`, spustí testy a restartuje službu. Když testy neprojdou, zůstane původní verze.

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

Při návratu ke starší verzi aplikace přepni před spuštěním i kód: `cd /srv/brigadnici-smeny && git checkout VERZE && npm run build`. Starší verze neumí databázi, kterou už upravila novější, použij proto zálohu z doby před nasazením.
