#!/usr/bin/env bash
# Runs the updater loop from docker-compose.yml against a fake `docker` and `sleep` on PATH:
# nothing is pulled or started. Needs the real `docker compose` (to render the file) and jq.
#   scripts/test-updater.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Render the compose file and take the updater's script (the output keeps compose's $$ escaping).
cat > "$tmp/env" <<'EOF'
ANTHROPIC_API_KEY=x
AETHERIS_APP_TOKEN=x
AETHERIS_API_TOKEN=x
SECRET_KEY=x
PUBLIC_URL=http://x
EOF
docker compose -f "$root/docker-compose.yml" --env-file "$tmp/env" config --format json \
  | jq -r '.services.updater.command[0]' | sed 's/\$\$/$/g' > "$tmp/loop.sh"
grep -q 'while :' "$tmp/loop.sh" || { echo "no updater loop found"; exit 1; }

mkdir "$tmp/bin"
# sleep: fails on a non-number like the real one; ends the loop after $ROUNDS rounds.
cat > "$tmp/bin/sleep" <<'EOF'
#!/usr/bin/env bash
echo "sleep $*" >> "$LOG"
[[ "$1" =~ ^[0-9]+[smhd]?$ ]] || exit 1
n=$(( $(cat "$STATE/rounds" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STATE/rounds"
[ "$n" -le "$ROUNDS" ] || kill "$PPID"
EOF
# docker: answers from files in $STATE, records every call in $LOG.
cat > "$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >> "$LOG"
args="$*"
case "$args" in
  "compose ps -q updater") echo upd0 ;;
  *"Labels"*" upd0") echo /home/someone/aetheris ;;
  "compose --project-directory /home/someone/aetheris "*" pull "*)
    [ -e "$STATE/pullfail" ] && { echo "toomanyrequests: rate limit" >&2; exit 1; }; exit 0 ;;
  *" ps -q aetheris") echo c-aetheris ;;
  *" ps -q web") echo c-web ;;
  "inspect -f {{.Config.Image}} c-"*) echo "ghcr/${args##*c-}:latest" ;;
  "inspect -f {{.Image}} c-"*) echo "sha256:old-${args##*c-}-000000000" ;;
  "image inspect -f {{.Id}} ghcr/aetheris:latest") echo "sha256:new-aetheris-000000000" ;;
  "image inspect -f {{.Id}} ghcr/web:latest") echo "sha256:old-web-000000000" ;;
  *" up -d --no-deps "*|"image rm "*) exit 0 ;;
  *) echo "unexpected: docker $args" >&2; exit 1 ;;
esac
EOF
chmod +x "$tmp/bin/"*

fail=0
run() { # name, UPDATE_INTERVAL, rounds, [pullfail]
  export LOG="$tmp/$1.log" STATE="$tmp/$1" ROUNDS="$3"
  mkdir -p "$STATE"; : > "$LOG"
  [ "${4:-}" = pullfail ] && touch "$STATE/pullfail"
  UPDATE_INTERVAL="$2" PATH="$tmp/bin:$PATH" timeout 10 sh "$tmp/loop.sh" > "$tmp/$1.out" 2>&1 || true
}
check() { # name, description, command...
  local name="$1" what="$2"; shift 2
  if "$@"; then echo "ok   $name: $what"; else echo "FAIL $name: $what"; fail=1; sed 's/^/     /' "$tmp/$name.out" "$tmp/$name.log"; fi
}

run update 5 1
check update "recreates only the service whose image changed" \
  bash -c "grep -c ' up -d --no-deps ' '$tmp/update.log' | grep -qx 1 && grep -q ' up -d --no-deps aetheris$' '$tmp/update.log'"
check update "compose runs with the host folder as project directory" \
  grep -q -- '--project-directory /home/someone/aetheris -f /srv/aetheris/docker-compose.yml --env-file /srv/aetheris/.env up' "$tmp/update.log"
check update "the replaced image is removed" grep -qx 'docker image rm sha256:old-aetheris-000000000' "$tmp/update.log"
check update "the log says what changed" grep -q 'new image for aetheris (ghcr/aetheris:latest old-aetheris -> new-aetheris)' "$tmp/update.out"
check update "never touches the updater itself" bash -c "! grep -q 'no-deps updater' '$tmp/update.log'"

run pullfail 5 3 pullfail
check pullfail "a failed pull is logged with the reason and the loop keeps going" \
  bash -c "[ \$(grep -c 'pull failed.*rate limit' '$tmp/pullfail.out') = 3 ] && ! grep -q ' up -d' '$tmp/pullfail.log'"

run badinterval 5min 2
check badinterval "a bad UPDATE_INTERVAL falls back to 300 instead of spinning" \
  bash -c "grep -q 'using 300' '$tmp/badinterval.out' && ! grep -q 'sleep 5min' '$tmp/badinterval.log' && grep -q '^sleep 300' '$tmp/badinterval.log'"

exit "$fail"
