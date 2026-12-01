# CLAUDE.md — rules for building DeskCut

Read `docs/PLAN.md`, `docs/ARCHITECTURE.md`, `docs/CONVENTIONS.md`, `docs/MCP.md` and `docs/SCREENS.md` before each step. Work one phase at a time; don't start the next phase until its "done when" line is true.

## Code style

- TypeScript, strict mode.
- One class per file, named like the file. Small classes with clear jobs; no "manager of everything".
- UI components are classes with `mount(parent)`, `update(state)` and `destroy()`. No UI framework.
- Colours, fonts, spacing and radius come from `src/renderer/styles/tokens.css` only. No hard-coded colours in components.
- State changes go through named actions in `src/renderer/state/actions.ts`.
- Saved data has a `schemaVersion`; shape changes need a migration (see `docs/CONVENTIONS.md`).
- Panels are registered with `PanelManager`, never opened directly.

## Rules that protect the design

- Every change to a project goes through a `Command` and the `History` stack. No direct edits to project state.
- Every Command, from the user or the AI, passes `Validator` first.
- AI edits only arrive as proposals. Nothing from MCP touches the timeline without Review, unless the project setting says otherwise.
- New transitions/effects need both a preview recipe and an FFmpeg recipe in `capabilities.ts`.
- FFmpeg and other heavy work run in the main process, never in the renderer.
- Preview uses proxies; export uses originals.

## Workflow

- Pull before each step; one commit per step with a clear message.
- After each step: list what changed, what to test by hand, and the commit message.
- `npm run check` (typecheck + lint + tests) must pass before committing.
- Test with recordings from different sources: phone screen recordings (variable frame rate), OBS, camera files, files with and without a separate camera.
- UI text never names a specific AI product: say "your AI" or "AI". The connected app's name only appears as connection info.
- Target machine: Intel i5-7200U, Windows 11. If something is slow there, it's a bug.
