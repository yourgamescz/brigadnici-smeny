#!/bin/sh
# Nasadí na dropletu novou verzi z GitHubu. Spouštěj jako root: /srv/brigadnici-smeny/deploy/update.sh
set -eu
cd "$(dirname "$0")/.."
previous=$(git rev-parse HEAD)

undo() {
  trap - EXIT
  git reset -q --hard "$previous"
  npm run -s build
  echo "Nová verze neprošla, běží dál ta původní." >&2
  exit 1
}

# Nová verze může měnit databázi, proto nejdřív záloha.
systemctl start brigadnici-smeny-backup.service
trap undo EXIT
git pull -q --ff-only
# Testy schválně zkoušejí i výpadky, proto se jejich výpis ukáže, jen když neprojdou.
output=$(npm test 2>&1) || { echo "$output" | tail -n 40 >&2; exit 1; }
npm run -s build
trap - EXIT

systemctl restart brigadnici-smeny
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if curl -fsS -H "CF-Connecting-IP: 127.0.0.1" -o /dev/null http://127.0.0.1:8790/prihlaseni 2>/dev/null; then
    echo "Nasazeno: $(git log -1 --format='%h %s')"
    exit 0
  fi
done
echo "Aplikace po nasazení neodpovídá. Podívej se do logu: journalctl -u brigadnici-smeny -n 50" >&2
echo "Návrat k předchozí verzi popisuje docs/PROVOZ.md, předtím běželo $previous" >&2
exit 1
