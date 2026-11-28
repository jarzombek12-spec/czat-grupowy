#!/usr/bin/env bash
# Uruchamia czat na tej maszynie i wystawia go pod publicznym adresem HTTPS
# (Cloudflare Quick Tunnel, bez konta).
#
# Adres zmienia się przy każdym ponownym starcie tunelu. To tymczasowy link
# do udostępniania, nie stały hosting.
#
# Na tej maszynie systemowe DNS zwraca adresy pośredniczące (198.18.0.1),
# które nie obsługują protokołu tunelu Cloudflare (port 7844). Skrypt
# pobiera prawdziwe adresy brzegowe przez DNS-over-HTTPS i uruchamia
# cloudflared w przestrzeni nazw z podmienionym /etc/hosts (bez root).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-3000}"
LOGDIR="$ROOT/logs"
PIDDIR="$ROOT/run"
DATA_DIR="${DATA_DIR:-$ROOT/data}"
UPLOADS_DIR="${UPLOADS_DIR:-$ROOT/uploads}"
HOSTS_FILE="$PIDDIR/hosts.cloudflare"
REFRESH="$ROOT/scripts/refresh-cloudflare-hosts.py"
export PORT DATA_DIR UPLOADS_DIR

mkdir -p "$LOGDIR" "$PIDDIR" "$DATA_DIR" "$UPLOADS_DIR"

CLOUDFLARED="${CLOUDFLARED:-}"
if [[ -z "$CLOUDFLARED" ]]; then
  if command -v cloudflared >/dev/null 2>&1; then
    CLOUDFLARED="$(command -v cloudflared)"
  elif [[ -x "$ROOT/bin/cloudflared" ]]; then
    CLOUDFLARED="$ROOT/bin/cloudflared"
  elif [[ -x "$HOME/.local/bin/cloudflared" ]]; then
    CLOUDFLARED="$HOME/.local/bin/cloudflared"
  else
    echo "Nie znaleziono cloudflared. Zainstaluj binarkę (linux-amd64) jako $ROOT/bin/cloudflared" >&2
    echo "https://github.com/cloudflare/cloudflared/releases/latest" >&2
    exit 1
  fi
fi

if ! command -v unshare >/dev/null 2>&1; then
  echo "Brak polecenia unshare — potrzebne do obejścia DNS." >&2
  exit 1
fi

is_ours() {
  local pid="$1" needle="$2" cmd
  [[ -n "${pid:-}" && -d "/proc/$pid" ]] || return 1
  cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  [[ -n "$cmd" ]] && grep -Fq "$needle" <<<"$cmd"
}

stop_pidfile() {
  local file="$1" needle="$2"
  if [[ -f "$file" ]]; then
    local pid
    pid="$(cat "$file" 2>/dev/null || true)"
    if is_ours "$pid" "$needle"; then
      pkill -TERM -P "$pid" 2>/dev/null || true
      kill "$pid" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8; do
        is_ours "$pid" "$needle" || break
        sleep 0.2
      done
      if is_ours "$pid" "$needle"; then
        pkill -9 -P "$pid" 2>/dev/null || true
        kill -9 "$pid" 2>/dev/null || true
      fi
    fi
    rm -f "$file"
  fi
}

stop_pidfile "$PIDDIR/server-loop.pid" "czat-grupowy-server-loop"
stop_pidfile "$PIDDIR/tunnel-loop.pid" "czat-grupowy-tunnel-loop"
# na wypadek ręcznie uruchomionego cloudflared
pkill -f "$CLOUDFLARED tunnel --no-autoupdate" 2>/dev/null || true
if command -v fuser >/dev/null 2>&1; then
  fuser -k "${PORT}/tcp" >/dev/null 2>&1 || true
  sleep 0.3
fi

: > "$LOGDIR/server.log"
: > "$LOGDIR/tunnel.log"

nohup bash -c "exec -a czat-grupowy-server-loop bash -c '
  cd \"$ROOT\"
  while true; do
    echo \"[\$(date -Iseconds)] start serwera na porcie $PORT\" >> \"$LOGDIR/server.log\"
    node src/server.js >> \"$LOGDIR/server.log\" 2>&1
    code=\$?
    echo \"[\$(date -Iseconds)] serwer zakończył pracę (kod \$code), restart za 2 s\" >> \"$LOGDIR/server.log\"
    sleep 2
  done
'" >/dev/null 2>&1 &
echo $! > "$PIDDIR/server-loop.pid"

ok=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 0.25
done
if [[ "$ok" -ne 1 ]]; then
  echo "Serwer nie wystartował. Ostatnie linie z $LOGDIR/server.log:" >&2
  tail -n 40 "$LOGDIR/server.log" >&2 || true
  exit 1
fi

# Pętla tunelu w osobnym pliku, żeby uniknąć problemów z cudzysłowami.
cat > "$PIDDIR/tunnel-loop.sh" <<LOOP
#!/usr/bin/env bash
set -u
HOSTS_FILE="$HOSTS_FILE"
CLOUDFLARED="$CLOUDFLARED"
PORT="$PORT"
LOG="$LOGDIR/tunnel.log"
URLFILE="$LOGDIR/public-url.txt"
REFRESH="$REFRESH"
while true; do
  echo "[\$(date -Iseconds)] odświeżanie adresów brzegowych Cloudflare" >> "\$LOG"
  if ! python3 "\$REFRESH" "\$HOSTS_FILE" >> "\$LOG" 2>&1; then
    echo "[\$(date -Iseconds)] błąd DoH, ponawiam za 5 s" >> "\$LOG"
    sleep 5
    continue
  fi
  echo "[\$(date -Iseconds)] start tunelu cloudflared (http2) -> http://127.0.0.1:\$PORT" >> "\$LOG"
  unshare --user --map-root-user --mount bash -c "
    mount --bind \"\$HOSTS_FILE\" /etc/hosts
    exec \"\$CLOUDFLARED\" tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:\$PORT
  " >> "\$LOG" 2>&1
  code=\$?
  echo "[\$(date -Iseconds)] tunel zakończył pracę (kod \$code), restart za 3 s" >> "\$LOG"
  sleep 3
done
LOOP
chmod +x "$PIDDIR/tunnel-loop.sh"

nohup bash -c "exec -a czat-grupowy-tunnel-loop bash $PIDDIR/tunnel-loop.sh" >/dev/null 2>&1 &
echo $! > "$PIDDIR/tunnel-loop.pid"

extract_url() {
  grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOGDIR/tunnel.log" 2>/dev/null | tail -n 1 || true
}

url=""
for _ in $(seq 1 90); do
  url="$(extract_url || true)"
  if [[ -n "$url" ]] && grep -q 'Registered tunnel connection' "$LOGDIR/tunnel.log" 2>/dev/null; then
    # trycloudflare czasem potrzebuje kilku sekund, zanim adres zacznie odpowiadać
    if curl -fsS --max-time 8 "$url/api/health" 2>/dev/null | grep -q '"ok":true'; then
      break
    fi
  fi
  if [[ ! -d "/proc/$(cat "$PIDDIR/tunnel-loop.pid" 2>/dev/null || echo 0)" ]]; then
    echo "Pętla tunelu zakończyła się nieoczekiwanie." >&2
    tail -n 80 "$LOGDIR/tunnel.log" >&2 || true
    exit 1
  fi
  sleep 1
done

if [[ -z "$url" ]]; then
  echo "Nie udało się odczytać publicznego adresu z logu tunelu." >&2
  echo "Sprawdź $LOGDIR/tunnel.log" >&2
  tail -n 80 "$LOGDIR/tunnel.log" >&2 || true
  exit 1
fi

health_ok=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 10 "$url/api/health" 2>/dev/null | grep -q '"ok":true'; then
    health_ok=1
    break
  fi
  sleep 1
done
if [[ "$health_ok" -ne 1 ]]; then
  echo "Tunel ogłosił adres $url, ale /api/health nie odpowiada poprawnie." >&2
  echo "Ostatnie linie $LOGDIR/tunnel.log:" >&2
  tail -n 40 "$LOGDIR/tunnel.log" >&2 || true
  exit 1
fi

echo "$url" | tee "$LOGDIR/public-url.txt"
