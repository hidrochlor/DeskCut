# DeskCut — Screens and behaviour

Source of truth: Design canvas → page "v2 · Studio layout". Numbers match the artboard titles.

## Fixed parts (always on screen)

| Part                              | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar (full width, 32 px panel) | logo · project name · save dot · version dropdown (Full cut / 60 s Short / Raw) · video shape (16:9 / 9:16 / 1:1) · plug icon (MCP status dot) · Export                                                                                                                                                                                                                                                                                                                             |
| Left bar (36 px, its own panel)   | Media · Layers · Transitions · Text … ✦ AI (purple dot = new from your AI) · Style · Settings                                                                                                                                                                                                                                                                                                                                                                                       |
| Canvas (dotted)                   | frame label · preview frame (fits the available height) · playback bar under the frame (back, play, forward, time … speed, volume, full screen (F): only the video, with a play / time / seek / mute / exit bar that shows while the mouse moves)                                                                                                                                                                                                                                   |
| Timeline                          | tool row (moments legend · split, duplicate to a row above (D), text, image, transition, picture-in-picture, keyframe (K), recipes · undo/redo · fit) · rows (icon + number labels) · clips with ◆ keyframe diamonds along the bottom and a shaded ramp + badge where a transition plays (click: jump there and open Transitions) · a yellow badge on clips a recipe made or shaped (click: Recipes) · playhead. The gap above it resizes it; double-click folds it to the tool row |

## Floating panels (one floating at a time; × or Esc closes)

Every panel except dialogs can also be **docked**: its dock button (or dragging it to the left/right edge of the canvas) puts it in a column beside the canvas, one per side, and it stays open next to the floating one. The pop-out button floats it again; the left-bar button hides it. Docks and sizes are remembered on this computer.

| #   | Panel        | Opens from                                                       | Placement                  | Common (visible)                                                                                                                                                                                                                                                                    | Folded under "More"                          |
| --- | ------------ | ---------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 4   | Clip         | double-clicking a clip (frame or timeline); a click only selects | fixed, top-right of canvas | size, snap position, layout (Corner / Side by side / Full screen / Off)                                                                                                                                                                                                             | crop, look, speed & sound, colour fix        |
| 5   | Transitions  | left bar; clicking a transition badge on a clip                  | fixed, top-left            | where (start / end of clip), None/Fade/Slide/Zoom, length · Keyframes (ease, clear, Rotate, Blur at the playhead) · Recipes (fill in, time blanks with Start / Playhead / End, apply, rename, keep for all, remove; "Made by …" + Remove when the selected clip came from a recipe) | —                                            |
| 7   | Media        | left bar                                                         | fixed, top-left            | file list, import                                                                                                                                                                                                                                                                   | —                                            |
| 8   | Export       | top bar                                                          | fixed, top-right           | version, shape, quality, Quick Sync                                                                                                                                                                                                                                                 | frame rate, bitrate, audio                   |
| 9   | AI           | ✦                                                                | right side, full height    | what your AI sees, activity, try-prompts                                                                                                                                                                                                                                            | —                                            |
| 6   | Review       | AI panel / banner                                                | right side, full height    | edits with checkboxes, ≈ closest match tags, apply / as new version / discard                                                                                                                                                                                                       | built-transition card (later)                |
| 12  | Layers       | left bar                                                         | fixed, top-left            | picture rows, sound rows, hide/lock/reorder, + rows                                                                                                                                                                                                                                 | —                                            |
| 14  | Text         | left bar                                                         | fixed, top-left            | fonts, headings, captions (each Brand / This video)                                                                                                                                                                                                                                 | —                                            |
| 15  | Style        | left bar (under ✦)                                               | right side, full height    | what this video changed from the brand kit, reset, save to brand                                                                                                                                                                                                                    | —                                            |
| 17  | Sound        | clicking a sound row                                             | fixed, top-left            | volume, lower when talking, fade                                                                                                                                                                                                                                                    | noise clean-up, speed & pitch, replace music |
| 11  | Version card | switching to the Short                                           | fixed, top-left            | layout (Camera on top / No camera / Split 50/50), follow the action, app button zones                                                                                                                                                                                               | —                                            |

## Dialogs (dim the editor)

| #   | Dialog               | Notes                                                                              |
| --- | -------------------- | ---------------------------------------------------------------------------------- |
| 2   | Connect your AI      | add to an AI app (or copy setup), project key, permission switches, waiting status |
| 10  | Brand kit draft      | after connecting: your AI's draft from your answers; save / ask to change / skip   |
| 16  | Settings (in editor) | "This project" + all-project sections; Done returns to editing                     |

## Start screen

| #   | Screen            | Notes                                                                                                                                                                                                                                                    |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Start a project   | name, what are you making (only changes what the AI looks for first), drop files, auto-import, create & connect AI, recent projects, ⚙; below: "How to get the best cut" (Script → Raw footage → First cut → Polish, a line of advice each; advice only) |
| 13  | Settings (global) | brand kit, editing rules, AI connection, export defaults, import & folders                                                                                                                                                                               |

## Tags used everywhere

- 🔗 **Brand** — follows the brand kit.
- 🟡 **This video** + ↺ — changed only in this video; ↺ resets to the brand kit.
- **≈ closest match** — the AI translated a request into the nearest supported option.
- Purple dot on ✦ — something new from your AI; clears when opened.
- UI copy never names a specific AI product. Say "your AI" / "AI".

## Removed / not doing

- Bottom bar (shape moved to the top bar, tools to the timeline's tool row, save state to the dot by the name).
- Stat cards in Media.
- Pill buttons and bare sliders in panels (now segmented options and value fields).

- Permanent right panel (now floats in).
- Zoom slider (Ctrl + scroll).
- - button on the timeline (adding rows lives in Layers; adding music lives in Media and Sound).
- Audio icon in the left bar (sound settings open from the sound row itself).
