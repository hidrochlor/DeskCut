# Conventions

How code is written in DeskCut, so it stays easy to read, debug and grow. Every rule here exists so that old ideas keep working (backward compatibility) and new ones can be added without rewrites (forward compatibility).

## Language and tools

- **TypeScript, strict mode.** Types describe the data once; the editor catches mistakes before the app runs.
- **Prettier** formats every file the same way. **ESLint** catches common bugs. Run `npm run check` before every commit.
- **Vitest** for tests. Anything with logic (state, project files, validator, commands) gets tests.

## UI: components, shared state, tokens

- **Components are classes.** Each extends `Component` (`src/renderer/core/Component.ts`): it builds its own element in `render()`, subscribes to state in `onMount()`, and cleans up in `destroy()`. One component per file, file named after the class.
- **One shared state store** (`src/renderer/state/`). Components read from it and change it only through named **actions** (`actions.ts`). Each action has a name, so in dev mode every change is logged: `[action] panel/open {id: "media"}`. If something looks wrong on screen, the log shows what changed it.
- **Design tokens only.** Colours, fonts, sizes, spacing and corner radius live in `src/renderer/styles/tokens.css`. Component CSS uses `var(--…)` and never a raw colour. Changing the look means editing one file.
- **CSS class names** follow `dc-block__element--modifier` (e.g. `dc-rail__btn--active`), one CSS file per component next to it.
- **No `innerHTML`** with dynamic text. Build elements with `h()` from `core/dom.ts`. The only exception is the fixed icon set in `core/icons.ts`.

## Growing without breaking (forward compatibility)

- **Registries instead of switch statements.** Panels, left-bar items and icons are registered in one list each. Adding a panel = one new file + one registry line; nothing else changes.
- **Additive changes.** Add new fields and options; don't rename or repurpose old ones. Optional new fields always have a default.
- **Panels own their content, not their frame.** `FloatingPanel` draws the frame (dot, title, ×, placement); a panel only supplies its body. New placements can be added to `PanelPlacement` without touching existing panels.

## Keeping old files working (backward compatibility)

- **Every saved file has a `schemaVersion`.** The project file, brand kit and settings each carry one.
- **Migrations.** When the shape of saved data changes, bump the version and add a migration step in `src/shared/schema/migrations.ts` (`v1 → v2`). Loading always runs the steps in order, so a file from any older version opens. Never edit an old migration; add a new one.
- **Unknown fields are kept.** If a file has fields this version doesn't know (made by a newer version), they're preserved on save, not dropped.
- **Deprecate, then remove.** Mark old fields `@deprecated` in the type with the replacement; keep reading them through a migration until the next major version.
- **The preload API is versioned** (`window.deskcut.apiVersion`). New calls are added; existing ones keep their shape.

## Commits

- One step = one commit. Message: `type(scope): what changed` (e.g. `feat(panels): add floating panel manager`). Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`.
- Every commit leaves `npm run check` green.
