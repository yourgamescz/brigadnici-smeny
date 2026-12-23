#!/bin/sh
# Nasadí na dropletu novou verzi z větve main. Sám ho každé dvě minuty spouští brigadnici-smeny-deploy.timer.
# Ručně jako root: /srv/brigadnici-smeny/deploy/update.sh
set -eu
cd "$(dirname "$0")/.."
data=/var/lib/brigadnici-smeny
failed=.git/nasazeni-selhalo
automatic=no
[ "${1:-}" != --auto ] || automatic=yes

# Dvě nasazení naráz by si přepisovala soubory.
exec 9>.git/nasazeni.lock
flock -n 9 || { echo "Nasazení už právě běží."; exit 0; }

previous=$(git rev-parse HEAD)
git fetch -q origin main
next=$(git rev-parse FETCH_HEAD)
if [ "$next" = "$previous" ]; then
  [ "$automatic" = yes ] || echo "Už běží nejnovější verze: $(git log -1 --format='%h %s')"
  exit 0
fi
if [ "$automatic" = yes ]; then
  # Kdo se ručně vrátil ke starší verzi, tomu ji automatika nepřepíše.
  [ "$(git branch --show-current)" = main ] || exit 0
  # Verze, která neprošla, se znovu nezkouší. Čeká se na další.
  [ "$(cat $failed 2>/dev/null || true)" != "$next" ] || exit 0
fi

undo() {
  trap - EXIT
  git reset -q --hard "$previous"
  npm run -s build
  echo "Nová verze neprošla, běží dál ta původní." >&2
  exit 1
}

run() {
  npm run -s build && cp deploy/*.service deploy/*.timer /etc/systemd/system/ && systemctl daemon-reload &&
    systemctl restart brigadnici-smeny || return 1
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 1
    curl -fsS -H "CF-Connecting-IP: 127.0.0.1" -o /dev/null http://127.0.0.1:8790/prihlaseni 2>/dev/null && return 0
  done
  return 1
}

# Nová verze může měnit databázi, proto nejdřív záloha. Má vlastní složku, aby nevytlačovala denní zálohy.
runuser -u brigadnici -- /usr/bin/node --disable-warning=ExperimentalWarning backup.mjs "$data/rozpis.sqlite" "$data/zalohy-nasazeni" 10
echo "$next" > $failed
trap undo EXIT
trap 'exit 1' INT TERM
git checkout -q main
git merge -q --ff-only "$next"
# Testy schválně zkoušejí i výpadky, proto se jejich výpis ukáže, jen když neprojdou.
output=$(npm test 2>&1) || { echo "$output" | tail -n 40 >&2; exit 1; }
trap - EXIT INT TERM

if run; then
  rm -f $failed
  echo "Nasazeno: $(git log -1 --format='%h %s')"
  exit 0
fi
echo "Nová verze po nasazení neodpovídá. Důvod: journalctl -u brigadnici-smeny -n 50" >&2
if git diff --quiet "$previous" "$next" -- drizzle; then
  git reset -q --hard "$previous"
  run && echo "Vrátila se původní verze a běží." >&2 || echo "Neběží ani původní verze." >&2
else
  # Starší verze by upravenou databázi neuměla otevřít.
  echo "Změnila se databáze, vrať se ručně podle docs/PROVOZ.md. Předtím běželo $previous" >&2
fi
exit 1
