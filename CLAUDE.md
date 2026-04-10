# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Single-file web application (`index.html`) — Mike's 52-Week Training Program tracker. No build system, no dependencies, no tests. Everything lives in one ~760-line HTML file containing inline CSS and vanilla JavaScript.

## Architecture

The app has three layers, all in `index.html`:

1. **CSS** (lines 10–182): Custom properties in `:root` for theming. Dark theme, responsive with mobile breakpoints at 800px and 400px. Mobile gets a hamburger sidebar and bottom nav.

2. **Data** (lines 213–301): Two main data structures:
   - `PHASES` — 16 training phases (Foundation → Assessment), each with week ranges, rep/set schemes, RPE targets, rest periods, and weekly tips
   - `DAYS` — 5 training days (Upper Push, Lower Body, Upper Pull, Cardio+Core, Full Body Metabolic), each with exercises including equipment, muscle targets, and form cues

3. **State & Rendering** (lines 303+): Vanilla JS with `state` object tracking current week/day/view and exercise completion. State persists to `localStorage` with `mk52-` prefixed keys. Rendering is imperative DOM manipulation — `render()` rebuilds the content area based on `state.view` ("workout" or "overview").

## Key Patterns

- **No framework** — direct DOM manipulation via `innerHTML` and `getElementById`
- **Equipment references** — exercises reference specific gear: Arcadia Max (cable machine), ABX (bench), SelectTech (adjustable dumbbells), Peloton (bike)
- **Phase-aware rendering** — the current phase is derived from `state.week` by matching against `PHASES[].start/end` ranges
- **Exercise completion** — tracked per week+day+exercise ID in `state.completed` object, persisted to localStorage

## Development

Open `index.html` directly in a browser. No server or build step required.
