#!/usr/bin/env bash
# Thanksgiving Reunion (photo booth + Feast Feud) — Docker installer.
#
#   bash thanksgiving-docker.sh            install or update, then start
#   bash thanksgiving-docker.sh stop       stop it
#   bash thanksgiving-docker.sh logs       follow the logs
#
# Optional settings (first install; afterwards edit .env in the install folder):
#   HOST_PORT=3001   port to open in the browser (default: 3000, or the next free one)
#   PUBLIC_URL=http://192.168.1.50:3001   address phones use (default: auto-detected)
#   HOST_PIN=2026    PIN for the host remote and editor (default: none)
#   INSTALL_DIR=~/thanksgiving-reunion
#
# e.g.  HOST_PIN=2026 bash thanksgiving-docker.sh
set -euo pipefail

DIR="${INSTALL_DIR:-$HOME/thanksgiving-reunion}"
say() { printf '\n  %s\n' "$*"; }
die() { printf '\n  ERROR: %s\n\n' "$*" >&2; exit 1; }

# ---- docker / compose (use sudo only if needed)
command -v docker >/dev/null 2>&1 || die "Docker is not installed. See https://docs.docker.com/engine/install/"
DOCKER="docker"
if ! docker info >/dev/null 2>&1; then
  if command -v sudo >/dev/null 2>&1 && sudo docker info >/dev/null 2>&1; then DOCKER="sudo docker"
  else die "Can't talk to Docker. Is it running? (try: sudo systemctl start docker)"; fi
fi
if $DOCKER compose version >/dev/null 2>&1; then COMPOSE="$DOCKER compose"
elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="${DOCKER%docker}docker-compose"
else die "Docker Compose is missing. Install the docker-compose-plugin package."; fi

case "${1:-install}" in
  stop) cd "$DIR" && $COMPOSE down; say "Stopped. Your photos and questions are kept in $DIR/data"; exit 0 ;;
  logs) cd "$DIR" && exec $COMPOSE logs -f ;;
  install|update|start) ;;
  *) die "Unknown command '$1'. Use: install, stop or logs" ;;
esac

# ---- unpack the app (keeps data/ and .env from an earlier install)
mkdir -p "$DIR"
sed '1,/^__ARCHIVE_BELOW__$/d' "$0" | base64 -d | tar -xz -C "$DIR"
mkdir -p "$DIR/data/photos"
cd "$DIR"

# ---- settings (.env is written once, then reused)
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if [ ! -f .env ]; then
  PORT_CHOSEN="${HOST_PORT:-}"
  if [ -z "$PORT_CHOSEN" ]; then
    PORT_CHOSEN=3000
    while port_busy "$PORT_CHOSEN"; do PORT_CHOSEN=$((PORT_CHOSEN + 1)); done
    [ "$PORT_CHOSEN" != 3000 ] && say "Port 3000 is taken on this machine, using $PORT_CHOSEN instead."
  fi
  IP="$( (ip route get 1.1.1.1 2>/dev/null || true) | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
  [ -z "$IP" ] && IP="$( (hostname -I 2>/dev/null || true) | awk '{print $1}')"
  URL="${PUBLIC_URL:-http://${IP:-localhost}:$PORT_CHOSEN}"
  cat > .env <<EOF
# Thanksgiving Reunion settings. After editing, run:  bash $(basename "$0")
HOST_PORT=$PORT_CHOSEN
PUBLIC_URL=$URL
HOST_PIN=${HOST_PIN:-}
EOF
fi

# Booth admin settings: added once (also to an older .env), then kept.
rand() { LC_ALL=C tr -dc "$1" < /dev/urandom 2>/dev/null | head -c "$2"; }
has() { grep -qE "^$1=." .env; }
NEW_SECRETS=""
if ! has ADMIN_PASSWORD; then
  WORDS=(turkey pumpkin gravy acorn harvest maple cranberry pecan cider stuffing)
  sed -i '/^ADMIN_PASSWORD=/d' .env
  echo "ADMIN_PASSWORD=${ADMIN_PASSWORD:-${WORDS[$((RANDOM % ${#WORDS[@]}))]}-$(rand 0-9 4)}" >> .env; NEW_SECRETS=1
fi
if ! has BOOTH_KEY; then sed -i '/^BOOTH_KEY=/d' .env; echo "BOOTH_KEY=${BOOTH_KEY:-$(rand A-Za-z0-9 24)}" >> .env; NEW_SECRETS=1; fi
if ! has STAFF_PIN; then sed -i '/^STAFF_PIN=/d' .env; echo "STAFF_PIN=${STAFF_PIN:-$(rand 0-9 4)}" >> .env; NEW_SECRETS=1; fi
grep -q '^# Optional email' .env || cat >> .env <<'EOF'
# Optional email for the booth's Email button (or set it in the admin panel > Settings):
# SMTP_HOST=smtp.gmail.com
# SMTP_PORT=465
# SMTP_USER=you@gmail.com
# SMTP_PASS=app-password
# SMTP_FROM=you@gmail.com
EOF
chmod 600 .env 2>/dev/null || true
# shellcheck disable=SC1091
set -a; . ./.env; set +a

# ---- build + start
say "Building and starting (the first time downloads Node and takes a minute or two)..."
$COMPOSE up -d --build

# ---- wait until it answers
ok=""
for _ in $(seq 1 60); do
  if command -v curl >/dev/null 2>&1; then curl -fsS -m 2 "http://127.0.0.1:$HOST_PORT/api/info" >/dev/null 2>&1 && ok=1
  elif command -v wget >/dev/null 2>&1; then wget -q -T 2 -O /dev/null "http://127.0.0.1:$HOST_PORT/api/info" && ok=1
  else ok=unknown; fi
  [ -n "$ok" ] && break
  sleep 2
done
[ -z "$ok" ] && { $COMPOSE logs --tail 40; die "It started but isn't answering on port $HOST_PORT. Logs are above."; }

cat <<EOF

  Thanksgiving Reunion is running (Docker container: thanksgiving-reunion)

  Home page    $PUBLIC_URL
  Game board   $PUBLIC_URL/feud/board        (TV)
  Host remote  $PUBLIC_URL/feud/host         (phone)${HOST_PIN:+   PIN: $HOST_PIN}
  Editor       $PUBLIC_URL/feud/editor
  Booth admin  $PUBLIC_URL/remote-admin      password: $ADMIN_PASSWORD
               Staff PIN on the booth screen (tap the title 3 times): $STAFF_PIN

  Booth computer: sign in to the booth admin, go to Settings > Booth computer and
  download the zip. Unzip it on the booth PC and double-click Start-Booth.bat.

  Installed in  $DIR   (photos + questions in $DIR/data)
  Settings      $DIR/.env   (address, passwords, PINs; re-run this script after editing)
  Stop          bash $(basename "$0") stop
  Logs          bash $(basename "$0") logs
  It starts again by itself after a reboot.

EOF
exit 0
__ARCHIVE_BELOW__
