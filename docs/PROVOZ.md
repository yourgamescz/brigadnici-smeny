# Provoz na dropletu

Adresa je https://brigadnici-smeny.yourgames.cz. Aplikace běží jako služba `brigadnici-smeny` na `127.0.0.1:8790`. Ven ji s HTTPS vystavuje proxy (Nginx nebo Caddy).

| Co | Kde |
| --- | --- |
| Aplikace | `/srv/brigadnici-smeny` |
| Nastavení a hesla | `/etc/brigadnici-smeny.env` |
| Databáze | `/var/lib/brigadnici-smeny/rozpis.sqlite` |
| Denní zálohy, posledních 30 | `/var/lib/brigadnici-smeny/zalohy/` |
| Log | `journalctl -u brigadnici-smeny` |

## První instalace

Příkazy spouštěj jako root. Potřeba je Node.js 24 v `/usr/bin/node`, Git, `curl` a `openssl`. Subdoména musí mít v DNS záznam A na adresu dropletu.

1. Uživatel a kód. Repozitář je soukromý, droplet potřebuje vlastní klíč jen pro čtení (GitHub → Settings → Deploy keys).

   ```sh
   adduser --system --group --no-create-home brigadnici
   git clone git@github.com:yourgamescz/brigadnici-smeny.git /srv/brigadnici-smeny
   cd /srv/brigadnici-smeny && npm test && npm run build
   ```

2. Nastavení. Hesla vyplň přímo na serveru, neposílej je chatem ani e-mailem.

   ```sh
   install -m 600 deploy/brigadnici-smeny.env.example /etc/brigadnici-smeny.env
   openssl rand -hex 32
   nano /etc/brigadnici-smeny.env
   ```

3. Služba a zálohy.

   ```sh
   cp deploy/*.service deploy/*.timer /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now brigadnici-smeny brigadnici-smeny-backup.timer
   systemctl start brigadnici-smeny-backup && journalctl -u brigadnici-smeny-backup -n 3
   ```

4. Proxy podle toho, co na dropletu běží. Hlavička `X-Real-IP` je povinná, bez ní nefunguje omezení pokusů o přihlášení.

   Caddy, certifikát si vyřídí sám:

   ```
   brigadnici-smeny.yourgames.cz {
     encode zstd gzip
     reverse_proxy 127.0.0.1:8790 {
       header_up X-Real-IP {remote_host}
     }
   }
   ```

   Nginx, certifikát doplní `certbot --nginx -d brigadnici-smeny.yourgames.cz`:

   ```nginx
   server {
     listen 80;
     server_name brigadnici-smeny.yourgames.cz;
     client_max_body_size 128k;
     gzip on;
     gzip_proxied any;
     gzip_types application/json text/css text/javascript;
     proxy_set_header Host $host;
     proxy_set_header X-Real-IP $remote_addr;

     location / { proxy_pass http://127.0.0.1:8790; }
     # Registrační odkaz nepatří do logu.
     location /registrace/ { access_log off; proxy_pass http://127.0.0.1:8790; }
   }
   ```

5. V DigitalOceanu zapni u dropletu **Backups → Daily**. Zálohy databáze výše leží na stejném disku, před ztrátou celého dropletu nechrání.

6. Přihlas se jako vedoucí. Tím se ověří HTTPS, databáze i e-maily.

## E-maily

Posílají se ze schránky `brigadnici-smeny@yourgames.cz` přes `smtp.seznam.cz`, port 465. DigitalOcean porty 25, 465 a 587 na dropletech [ve výchozím stavu blokuje](https://docs.digitalocean.com/support/why-is-smtp-blocked/). Z dropletu to ověříš takhle:

```sh
timeout 5 bash -c '</dev/tcp/smtp.seznam.cz/465' && echo jde || echo blokované
```

Když je spojení blokované:

1. Požádej podporu DigitalOceanu o odblokování. Náhradní port 2525 Seznam nemá.
2. Nebo vyplň `RESEND_API_KEY`. E-maily půjdou přes HTTPS a odesílatel zůstane stejný, doména se ale musí v Resendu ověřit v DNS.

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
