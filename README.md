# react-brick-shooter

A 4-sided brick-shooting puzzle game built with React, TypeScript, HTML5 Canvas, and Tailwind CSS.

Fire bricks inward from any of the four 3-deep outer queues into the central arena. Each queued brick carries a directional arrow from its launch side: bricks slide along their arrow until stopped by another brick, fly straight off the board if unblocked, and resume sliding whenever blockers ahead are cleared. Connect **3 or more** bricks of the same color orthogonally to clear them.

## Features

- **Two Game Modes**
  - **Strategy Mode**: Plan moves at your own pace with up to 30 steps of Undo history. Eliminate every brick on the board to advance to the next level.
  - **Arcade Mode**: Timed auto-shots build pressure and fire automatically when the gauge fills, accelerating as waves progress. Manual shots and clears relieve pressure.
- **Special Bricks**
  - **Target**: Marked with a high-contrast ring; awards bonus points when cleared.
  - **Bomb**: Spawns on the board and in queues with a 1–3 countdown and a colored border matching standard brick colors; forms elimination groups with matching bricks (losing 1 count on 3-match, 2 counts on 4+ combinations) or adjacent eliminations, rerolling its color on each count loss and detonating a 3×3 blast at count 1.
  - **Stone**: Spawns only on board start (`1` on level 1, `1–2` on level 2, `1–3` on level 3, `3–5` on levels 4+) with a 1–3 countdown and a colored border; forms elimination groups with matching bricks (losing 1 count on 3-match, 2 counts on 4+ combinations) or adjacent eliminations, rerolling its color on each count loss and clearing at count 1 (or shattered immediately by any Bomb blast regardless of count).
- **Adjustable Difficulty & Board Size**
  - **3 to 10 Brick Colors** (default `5`), with directional arrows rendered on every queued brick showing its flight direction when unblocked.
  - **Resizable Board (`10×10` to `20×20`, step `2`)**: Symmetrically expands or shrinks around the existing center cluster, with optional switches to:
    - **Randomize queues on resize** (default off)
    - **Add/trim bricks on resize** (default off) — randomly adds 8 non-matching outer-perimeter bricks per step when enlarging (without filling interior gaps) or removes 8 outer bricks per step when shrinking while preserving Target bricks.
  - **Randomize undone brick** (Strategy mode, default off): Replaces only the single front brick of the undone lane with a random color on Undo.
- **Save & Restore Gallery**
  - Dedicated inline **Saved Games** view matching the main layout width (`Save / Load` in the header or Pause overlay).
  - Displays up to 20 saved slots as a gallery of live miniature board thumbnails rendered directly from saved JSON state (no screenshots stored).
  - Preserves board layout, all 4 queues, score, level/wave, undo history, Arcade timer, and toggle settings.
  - Supports **Export JSON** and **Import JSON** backups alongside browser `localStorage` persistence.
- **Audio & Persistence**
  - Launches directly into your last game position with no splash screen, automatically updating `lastGame` in `localStorage` on every turn.
  - Synthesized Web Audio sound effects for landing, combo clears, bomb blasts, undo, level clear, and game over (with a persistent `Sound` volume slider and `M` mute shortcut).
  - Persistent per-mode best scores and highest levels stored in `localStorage`.

## Controls & Shortcuts

| Input | Action |
| --- | --- |
| **Click / Tap outer brick** | Fire the front brick from that lane into the board |
| **`Z`** | Undo last move (Strategy mode) |
| **`P`** or **`Esc`** | Pause / Resume (or close open views) |
| **`R`** | Restart current game |
| **`M`** | Mute / Unmute sound effects |

## Tech Stack

- **Framework**: React 19 + TypeScript + Vite
- **Rendering**: HiDPI HTML5 Canvas (`BrickShooterGame` engine + live thumbnail renderer)
- **Styling**: Tailwind CSS v4 + Lucide React icons
- **Audio**: Web Audio API (`SoundEngine`)

## Project Structure

```text
├── index.html
├── metadata.json
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src
    ├── App.tsx                       # Main game layout, HUD controls, overlays, and view switching
    ├── index.css                     # Tailwind CSS v4 setup and typography utilities
    ├── main.tsx                      # React entry point
    ├── components
    │   └── SaveRestoreView.tsx       # Saved games thumbnail gallery and JSON import/export UI
    └── game
        ├── engine.ts                 # Game state, physics/matching, resize logic, canvas & thumb renderers
        ├── sound.ts                  # Web Audio API synthesized sound effects
        ├── storage.ts                # localStorage high scores, save slots, and JSON state validation
        └── types.ts                  # Shared TypeScript interfaces and types
```

## Getting Started

Install dependencies and start the development server (runs on port `3000`):

```bash
npm install
npm run dev
```

### Available Scripts

- `npm run dev` — Start the Vite dev server on `http://localhost:3000`
- `npm run build` — Build the production bundle into `dist/`
- `npm run preview` — Preview the production build locally
- `npm run lint` — Run TypeScript type checking (`tsc --noEmit`)
- `npm run clean` — Remove build artifacts (`dist`, `server.js`)
