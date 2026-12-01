# DeskCut — Screens and behaviour

Source of truth: Design canvas → page "v2 · Studio layout". Numbers match the artboard titles.

## Fixed parts (always on screen)

| Part                                                      | Contents                                                                                                                                        |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar (full width)                                      | logo · project name · version dropdown (Full cut / 60 s Short / Raw) · plug icon (MCP status dot) · Export                                      |
| Left bar (44 px, joins the top bar; rounded inner corner) | Media · Layers · Transitions · Text … ✦ AI (purple dot = new from your AI) · Style · Settings                                                   |
| Canvas (dotted)                                           | frame label · preview frame (fits the available height) · playback bar under the frame (back, play, forward, time … speed, volume, full screen) |
| Timeline                                                  | header (moments legend, Ctrl + scroll to zoom) · rows: Text, Video 2, Video 1, Sound 1, Sound 2, Music · ◆ transition markers · playhead        |
| Bottom bar                                                | video shape (16:9 / 9:16 / 1:1) · insert tools (split, text, image, transition, picture-in-picture) · undo/redo · saved                         |

## Floating panels (one at a time; × or Esc closes)

| #   | Panel        | Opens from                               | Placement                  | Common (visible)                                                                      | Folded under "More"                          |
| --- | ------------ | ---------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------- |
| 4   | Clip         | clicking a clip in the frame or timeline | fixed, top-right of canvas | size, snap position, layout (Corner / Side by side / Full screen / Off)               | crop, look, speed & sound, colour fix        |
| 5   | Transition   | clicking a ◆                             | next to the ◆              | Cut/Fade/Slide/Zoom, length, use on every cut                                         | more styles                                  |
| 7   | Media        | left bar                                 | fixed, top-left            | stat cards, file list, import                                                         | —                                            |
| 8   | Export       | top bar                                  | fixed, top-right           | version, shape, quality, Quick Sync                                                   | frame rate, bitrate, audio                   |
| 9   | AI           | ✦                                        | right side, full height    | what your AI sees, activity, try-prompts                                              | —                                            |
| 6   | Review       | AI panel / banner                        | right side, full height    | edits with checkboxes, ≈ closest match tags, apply / as new version / discard         | built-transition card (later)                |
| 12  | Layers       | left bar                                 | fixed, top-left            | picture rows, sound rows, hide/lock/reorder, + rows                                   | —                                            |
| 14  | Text         | left bar                                 | fixed, top-left            | fonts, headings, captions (each Brand / This video)                                   | —                                            |
| 15  | Style        | left bar (under ✦)                       | right side, full height    | what this video changed from the brand kit, reset, save to brand                      | —                                            |
| 17  | Sound        | clicking a sound row                     | fixed, top-left            | volume, lower when talking, fade                                                      | noise clean-up, speed & pitch, replace music |
| 11  | Version card | switching to the Short                   | fixed, top-left            | layout (Camera on top / No camera / Split 50/50), follow the action, app button zones | —                                            |

## Dialogs (dim the editor)

| #   | Dialog               | Notes                                                                              |
| --- | -------------------- | ---------------------------------------------------------------------------------- |
| 2   | Connect your AI      | add to an AI app (or copy setup), project key, permission switches, waiting status |
| 10  | Brand kit draft      | after connecting: your AI's draft from your answers; save / ask to change / skip   |
| 16  | Settings (in editor) | "This project" + all-project sections; Done returns to editing                     |

## Start screen

| #   | Screen            | Notes                                                                                                                                  |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Start a project   | name, what are you making (only changes what the AI looks for first), drop files, auto-import, create & connect AI, recent projects, ⚙ |
| 13  | Settings (global) | brand kit, editing rules, AI connection, export defaults, import & folders                                                             |

## Tags used everywhere

- 🔗 **Brand** — follows the brand kit.
- 🟡 **This video** + ↺ — changed only in this video; ↺ resets to the brand kit.
- **≈ closest match** — the AI translated a request into the nearest supported option.
- Purple dot on ✦ — something new from your AI; clears when opened.
- UI copy never names a specific AI product. Say "your AI" / "AI".

## Removed / not doing

- Permanent right panel (now floats in).
- Zoom slider (Ctrl + scroll).
- - button on the timeline (adding rows lives in Layers; adding music lives in Media and Sound).
- Audio icon in the left bar (sound settings open from the sound row itself).
