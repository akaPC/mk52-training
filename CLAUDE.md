# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Single-file web application (`index.html`, ~8,000 lines) — Mike's 52-Week Training Program tracker, installable as a PWA (`manifest.json`, `sw.js`). No build system, no npm dependencies, no tests. Inline CSS and vanilla ES5-style JavaScript (`var`, no arrow functions, no async/await). The only external resource is Google Fonts. The `cloudflare/` folder holds the separate sync Worker (plain ES module, deployed with `npx wrangler`, never bundled into the app).

## Layout of `index.html`

1. **CSS** (`<style>` near the top, ~730 lines): custom properties on `:root` with a `html.light` override. Mobile breakpoints at 800px and 400px (hamburger sidebar, bottom nav); desktop breakpoints at 1200px and 1600px (multi-column exercise grid, sticky muscle map).
2. **Data** (first ~900 lines of the `<script>`):
   - `PROGRAMS` — per-profile (`mike`, `partner`) phase definitions: 16 phases with week ranges, set/rep/RPE/rest schemes and weekly tips.
   - `EQUIPMENT` — Mike's gear; `def:true` items are enabled by default.
   - `EXERCISE_DB` — ~200 exercises with id, name, equipment requirements (`eq`), movement pattern (`p`), muscles, cue.
   - `DAY_TEMPLATES` / `REGIMENS` — days are built from pattern slots (`{p:"chest-press"}`, optionally `ex:` to force a specific exercise). `generateDays()` resolves slots against owned equipment into `PROGRAMS[profile].generatedDays`.
3. **State & storage** — `state` object; `saveState()` / `loadProfileState()` persist to localStorage under `mk52-{profile}-{key}` (a few global keys use `mk52-{key}`). Reads go through `lsJSON` / `lsGet` so a bad key never aborts the load.
4. **Cloud sync** — optional last-write-wins sync of a PIN-encrypted blob to a Cloudflare Worker + D1 (`cloudflare/worker.js`; deploy notes in `cloudflare/README.md`). The client talks to it only through the `cloud` adapter (four routes). Server URL/app key come from `SYNC_URL_DEFAULT`/`SYNC_KEY_DEFAULT` or the per-device `mk52-sync-url`/`mk52-sync-key` keys. See the sync invariants in memory: pull before push, `sync.hydrated` gate, timestamp guard, local snapshots, local-dirty fingerprint. `node cloudflare/dev-server.mjs` runs the Worker locally on Node's built-in SQLite; with `MK52_STATIC=.` it also serves the app on the same origin.
5. **Rendering** — `render()` rebuilds the content area via `innerHTML` based on `state.view` (`workout`, `overview`, `progress`, `equipment`, `changelog`). Mostly string-built HTML with inline `onclick` handlers.
6. **Features** — rest/session timers (Web Audio, notifications, wake lock), progressive-overload suggestions (`suggestNextWeight`, `recommendStartWeight`, `minIncrementForEx`), achievements, body stats with RENPHO/AI and Apple Health import, exercise swap/add/remove, undo, changelog.
7. **`CHANGELOG` array** — near the end of the script. Every user-visible change gets a new entry at the top with today's date and a version bump; the service-worker `CACHE` name in `sw.js` should match the version.

## Key Patterns

- **Log keys** are `"{week}-{day}-{exerciseId}"`; exercise ids contain dashes, so split on the first two dashes only (see `getExerciseHistory`, `findMostRecentLogForExercise`).
- **Phase-aware rendering** — `getPhase(state.week)` matches `PHASES[].start/end`; `getScheme()` applies regimen overrides.
- **Equipment references** — add new gear to `EQUIPMENT`, then exercises to `EXERCISE_DB`; extend `minIncrementForEx` if it uses different micro-plates.

## Development

Open `index.html` directly, or serve the folder with `python3 -m http.server` (the `.claude/launch.json` preview config does this). Quick syntax check after edits:

```bash
node -e "new Function(require('fs').readFileSync('index.html','utf8').split('<script>')[1].split('</script>')[0])"
```
