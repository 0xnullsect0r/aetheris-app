# HANDOFF: Aetheris app

State of the app repo for the next agent. Updated 2026-12-28.

## Where things are

- **Live instance:** https://aetheris.aricummings.com runs `ghcr.io/0xnullsect0r/aetheris-web:latest`.
  - Container `deploy-aetheris-web-1` on the web host.
  - `ari-update.timer` there pulls each release within a minute.
  - `/api/health` answers `{"ok":true,"version":"vX.Y.Z"}`.
- **Releases:** a `v*` tag builds everything (`.github/workflows/release.yml`):
  - the web image;
  - the APKs: phone `Aetheris.apk` and watch `Aetheris-wear.apk`, plus versioned copies;
  - the Play bundles;
  - `docker-compose.yml` and `default.env.example`;
  - `SHA256SUMS`.
  - The repo variable `PLAY_SKIP=true` keeps Play uploads off. Android builds reach Ari through the GitHub
    release only.
- **Release watcher:** `scripts/release-watch.sh`, run every 15 min by the systemd user timer
  `aetheris-app-watch.timer` on the workstation. Unit files are in `infra/systemd/`; install with
  `cp infra/systemd/* ~/.config/systemd/user/ && systemctl --user enable --now aetheris-app-watch.timer`.
  - It checks that the latest GitHub release is live on the site within 20 min.
  - It checks that the release has its APKs, compose file and checksums, and that the stable APK feed
    (`releases/latest/download/Aetheris.apk`, `Aetheris-wear.apk`) downloads.
  - It checks that `/login` answers and that CI on main is green.
  - Reports go to `~/.cache/aetheris-app-watch/report-<date>.txt`. On a problem the unit exits non-zero, which
    shows in `systemctl --user status aetheris-app-watch` and the journal.

- **Project status tag:** the brain computes it (`status` on each project thread, aetheris/appview.py) and the
  clients show it as is. `apps/web/lib/project-status.ts` and Android `core/ProjectStatus.kt` keep the same rules
  only for older backends. Any rule change goes into all three plus `spec/project-status-cases.json`.

- **States (backend contract, 2026-12-28):**
  - working (ok), reviewing (info), awaiting / "awaiting approval" (info);
  - archived, labelled "archived · done" or "archived · saved for later" (muted), with the thread's
    `archive: "done"|"later"`;
  - exceptions only: alert "alert · review overdue" (danger) and blocked "blocked · on hold" (warn).
  - Clients show `status` as is and group the Archived section by `archive`.
- **Native desktop view:** eDEX-DE's Aetheris view (`~/eDEX-DE`, owned by the edex-de agent, GPL; don't copy
  code there). It mirrors this browser UI: same fixed tag colours, status bar and live stream.
- **Phone:** Stop Aetheris and Stop all agents live in the three-dot menu (web phone layout and Android). There
  are no per-row stop buttons; an agent is stopped from inside its project.

## Rules learned the hard way

- **Release batching:** tag at most **one release per 30 minutes** unless Ari asks. Every tag recreates the web
  container and gives Ari 10-30 s of 502/504. Push to main untagged in between.
- **Shared tags:** other tools push `v*` tags too. Run `git fetch --tags` before picking a version.
- **One agent per repo:** parallel sub-agents work in `.claude/worktrees` (git worktrees) and never commit to
  main. Stage exact paths.
- **Backend:** never edit `~/aetheris-src` (the orchestrator; the aetheris agent owns it). Send backend needs as
  a spec through Aetheris.

## Verified on the live release (2026-12-28, v0.5.65)

- **Self-updater:** the `docker-compose.yml` in the v0.5.65 release is identical to the repo's. Its updater
  (health check, rollback, bad-image skip, host project folder) passes `scripts/test-updater.sh` (19/19, fake
  `docker`). Ari's own instance uses `ari-update.timer`, not this updater, so the self-hosted updater was never
  run against a real install.
- **Connection:** in a headless browser on the live site, the event stream reopened at once from the newest event
  when the network came back. Earlier checks: it recovers after a web-container restart, and
  `ping=1` keep-alives work. The badge kept saying "live" while the device was offline. The fix (offline at once)
  is on main and ships in the next tag.
- **Scroll stability:** the rail and inspector keep `scrollTop` across status ticks (stable DOM order plus CSS
  `order`, `overflow-anchor: none`). Checked by holding mid-list for 80 s on the live site.

## Open

- **Voice picker:** the app side is ready, but the brain has no voices endpoint. Needed in the orchestrator:
  - `GET /app/v1/voices` returning `{"voices":[{"id","name","provider"}],"current":"<id>"}`;
  - honouring `"voice": "<id>"` in the body of `POST /app/v1/tts`.
  - Until then the picker stays hidden.
- **Owner-only (Ari):**
  - Run the on-phone wake-word and tile checklist in `docs/PLAN-ASSISTANT.md`, including the Play closed-test
    install.
  - Update the Play data-safety form (audio goes only to Ari's own server).
  - Only if hands-free ever comes to Play: the microphone foreground-service declaration and demo video (draft
    in the plan).
- **Not verified on devices:** Android changes since v0.5.55 have unit tests and CI only, no real phone or watch
  run. These are the status tag, Stop retry, the status line, the activity feed, the QS tile, list stability and
  the M4 items.
