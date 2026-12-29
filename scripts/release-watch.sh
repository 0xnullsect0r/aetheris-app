#!/usr/bin/env bash
# Release watcher for the Aetheris app (run by a systemd user timer on the maintainer's workstation, see
# HANDOFF.md): the newest GitHub release must be live on the site within RELEASE_WATCH_GRACE minutes, its
# APKs must download, the site must be healthy and CI on main green. Writes a report and exits non-zero when
# something needs attention, so `systemctl --user status aetheris-app-watch` and the journal show it.
#
#   RELEASE_WATCH_SITE   the live instance (default https://aetheris.aricummings.com)
#   RELEASE_WATCH_REPO   GitHub repo (default 0xnullsect0r/aetheris-app)
#   RELEASE_WATCH_GRACE  minutes a new release gets to go live (default 20)
#   RELEASE_WATCH_OUT    report directory (default ~/.cache/aetheris-app-watch)
set -u
site=${RELEASE_WATCH_SITE:-https://aetheris.aricummings.com}
repo=${RELEASE_WATCH_REPO:-0xnullsect0r/aetheris-app}
grace=${RELEASE_WATCH_GRACE:-20}
out=${RELEASE_WATCH_OUT:-$HOME/.cache/aetheris-app-watch}
mkdir -p "$out"
report="$out/report-$(date +%F).txt"
problems=()

# GitHub's API: through gh when it is signed in (5000 requests/h), else anonymous (60/h per address, shared)
gh_api() {
    if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then gh api "$1" 2>/dev/null
    else curl -fsS -m 20 "https://api.github.com/$1" 2>/dev/null; fi
}
rel=$(gh_api "repos/$repo/releases/latest")
tag=$(printf '%s' "$rel" | jq -r '.tag_name // empty' 2>/dev/null)
published=$(printf '%s' "$rel" | jq -r '.published_at // empty' 2>/dev/null)
assets=$(printf '%s' "$rel" | jq -r '.assets[].name' 2>/dev/null)
[ -n "$tag" ] || problems+=("GitHub: could not read the latest release of $repo")

health=$(curl -fsS -m 15 "$site/api/health" 2>/dev/null)
live=$(printf '%s' "$health" | jq -r 'select(.ok == true) | .version // empty' 2>/dev/null)
if [ -z "$live" ]; then
    problems+=("site: $site/api/health is not ok (${health:-no answer})")
elif [ -n "$tag" ] && [ "$live" != "$tag" ] && [ "$(printf '%s\n%s\n' "$live" "$tag" | sort -V | head -n 1)" = "$live" ]; then
    # behind the newest release (ahead is fine: a release's image goes live before its GitHub release is published)
    age=$(( ($(date +%s) - $(date -d "$published" +%s 2>/dev/null || date +%s)) / 60 ))
    [ "$age" -lt "$grace" ] || problems+=("site runs $live but $tag was released $age min ago (web host updater: ari-update.timer on web)")
fi
code=$(curl -s -o /dev/null -m 15 -w '%{http_code}' "$site/login")
[ "$code" = 200 ] || problems+=("site: /login answered $code")

if [ -n "$tag" ]; then
    v=${tag#v}
    for a in "Aetheris-$v.apk" "Aetheris-$v-wear.apk" Aetheris.apk Aetheris-wear.apk docker-compose.yml SHA256SUMS; do
        grep -qx "$a" <<<"$assets" || problems+=("release $tag lacks $a")
    done
    # the stable APK feed the phone's updater and the docs link to
    for a in Aetheris.apk Aetheris-wear.apk; do
        c=$(curl -s -o /dev/null -L -r 0-0 -m 30 -w '%{http_code}' "https://github.com/$repo/releases/latest/download/$a")
        case "$c" in 200|206) ;; *) problems+=("APK feed: releases/latest/download/$a answered $c") ;; esac
    done
fi

ci=$(gh_api "repos/$repo/actions/workflows/ci.yml/runs?branch=main&per_page=1" |
    jq -r '.workflow_runs[0] | "\(.status) \(.conclusion) \(.head_sha[0:7])"' 2>/dev/null)
case "$ci" in
    "completed success "*|in_progress*|queued*) ;;
    *) problems+=("CI on main: ${ci:-unknown}") ;;
esac

{
    echo "$(date -Is) latest=$tag live=$live ci=${ci:-?}"
    if [ ${#problems[@]} -eq 0 ]; then echo "  ok"; else printf '  PROBLEM: %s\n' "${problems[@]}"; fi
} | tee -a "$report"
find "$out" -name 'report-*.txt' -mtime +30 -delete 2>/dev/null
[ ${#problems[@]} -eq 0 ]
