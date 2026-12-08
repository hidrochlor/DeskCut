# DeskCut

A PC video editor for solo creators. The video stays the focus; every advanced control lives in a floating panel that opens when you click something. You can drive it with your own AI app over MCP (from phase P4).

Working name. Status: **P10 — Board, chat and history** done (the board as the plan your AI works through step by step, in-app chat with your own key, History, Review inside the AI panel, Settings → Connections and Keyboard shortcuts). Earlier: **P8 — Transitions, sound and look** (motion transitions you can build yourself; fades, music that lowers itself while someone talks, noise clean-up; crop edges, rounded corners, colour fix; export defaults in Settings). Before that, **P7 — Versions & Shorts** (9:16 Shorts with camera-on-top layouts, a crop that follows the action, app button zones, bringing in changes; the AI picks moments for a Short. Captions, brand kit, AI edits with review, export, editing and saving from earlier phases). Next: the rest of P8 (image edit mode, speed, logo / intro).

## Run it

Requirements: Node.js 22.12 or newer, Windows 11 / macOS / Linux.

```
npm install
npm run dev
```

`npm run dev` opens the app with live reload. Other commands:

| Command          | What it does                                        |
| ---------------- | --------------------------------------------------- |
| `npm run build`  | builds the app into `out/`                          |
| `npm start`      | runs the built app                                  |
| `npm run check`  | type check + lint + tests (run before every commit) |
| `npm test`       | tests only                                          |
| `npm run format` | formats all files                                   |

## Where things are

| Path                   | What                                                       |
| ---------------------- | ---------------------------------------------------------- |
| `docs/PLAN.md`         | phases P0–P10 and what "done" means for each               |
| `docs/ARCHITECTURE.md` | how the app is put together, data model                    |
| `docs/CONVENTIONS.md`  | coding rules, compatibility rules                          |
| `docs/MCP.md`          | how AI apps connect and what they can do                   |
| `docs/SCREENS.md`      | every panel and screen, mapped to the design canvas        |
| `CLAUDE.md`            | rules for AI coding assistants working in this repo        |
| `src/main/`            | Electron main process (windows, files, later FFmpeg)       |
| `src/preload/`         | the small, typed bridge between UI and main                |
| `src/renderer/`        | the UI: `core/`, `state/`, `styles/`, `shell/`, `panels/`  |
| `src/shared/`          | types and logic used everywhere (project file, migrations) |
| `tests/`               | Vitest tests                                               |

Design reference: the Design canvas, page "v2 · Studio layout".
