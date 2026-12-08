# DeskCut — MCP design

MCP is the standard plug between an AI app (the MCP _client_: Claude Desktop or any other MCP-capable app) and DeskCut (the MCP _server_). Nothing here assumes a specific model or app. DeskCut describes what it can do as **tools** (actions) and **resources** (documents the AI can read). The AI picks tools; DeskCut checks and runs them.

## Connecting

1. Start screen → "Create & connect AI", or the plug icon in the editor's top bar: a pop-up shows the status, with a link to Settings → Connections → MCP.
2. "Add to an AI app" lists apps DeskCut can set up itself (Claude Desktop today; it merges into the app's settings and keeps a backup). "Copy setup for other apps" copies the `mcpServers` entry for any MCP-capable app.
3. The entry starts DeskCut's own executable in Node mode with `out/main/mcp.js`, and passes `DESKCUT_BRIDGE` (where the app writes its address) and `DESKCUT_KEY`.
4. **One key per PC.** The MCP program sends it with every call; the app refuses calls without it and refuses web pages. The AI only ever sees the project that is open. "New key" invalidates old setups.
5. The plug icon dot: green = an AI app is connected (it says hello every 20 s), yellow = waiting. Click it for a one-line pop-up: MCP connected / not connected, the app's name, and a link to Settings.

**In-app chat (P10).** The chat in the AI panel uses these same tools, run by the app itself with the creator's own API key (Settings → Connections → API key). It adds one tool, `read_resource(uri)`, because a chat model can't read MCP resources. Its proposals carry the client name "DeskCut chat" (Review shows FROM THE CHAT). The MCP permission switches apply to the chat too.

How a call travels: AI app → `deskcut-mcp` (stdin/stdout, MCP JSON-RPC) → HTTP POST to `127.0.0.1:<port>/rpc` → app runs the tool on the open project → result back the same way.

## Permission switches (Settings → This project, stored per project)

- Read the timeline and clip names — on
- Listen to sound levels — on
- Look at still frames when it asks — on
- Plan on the board first, then edit one step at a time — **on** (see Plan first)
- Apply edits without asking me — **off** (proposals only)

## Resources (read every session)

| Resource                 | Content                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `deskcut://project`      | name, type, versions, lengths, media list                                                |
| `deskcut://timeline`     | rows and clips of the open version (P4)                                                  |
| `deskcut://brand-kit`    | global kit: colours, fonts, text styles, editing rules                                   |
| `deskcut://style`        | this video's style = brand kit + overrides, with which items differ                      |
| `deskcut://capabilities` | every transition, layout, text style and effect the editor supports, with allowed values |
| `deskcut://recipes`      | every recipe (project, all projects, built in) with its params and steps (P9)            |
| `deskcut://transcript`   | not a resource: use the `get_transcript` tool (P6b)                                      |

## Tools

Read (P4, built):

- `get_project()` → name, type, versions (length, shape), files, what the AI may do
- `get_timeline(version?)` → rows top to bottom (the bottom video row is marked `main: true`), clips with start/end, in/out, position, volume, and `blackGaps` (stretches with no picture)
- `get_audio_levels(version?, from?, to?, every?)` → dB over time of all audible rows, quiet stretches (< −40 dB for ≥ 1 s)
- `get_scene_changes(version?, from?, to?, sensitivity?)` → times where the picture changes a lot (FFmpeg scene score)
- `get_frames(version?, times[] | from+to+every)` → up to 12 JPEG stills, rendered with the export code
- `get_transcript(version?, row?, from?, to?)` (P6b) → what's said, as short lines with timeline times; files not written down yet are started (or the AI is told the user must switch on Auto captions once to download the engine)

Board (P10, built):

- `get_board()` → the board (goal, mood words, target length, story parts, moments to keep, references, look, sound, steps, notes), `cantDoYet` (from DeskCut's log of refused requests, with what the AI will do instead) and the same as markdown (`editMd`); a hint when it is empty
- `set_board(board)` → saves the fields sent (each replaces the old one) straight away, marked as the AI's; the user sees it on the board and can undo the AI's last change. It never touches the timeline. Unknown fields are ignored and named in the answer.

Propose (P5, built):

- `propose_edits(version?, summary, request?, changes[])` → creates a proposal for Review; returns its id, accepted changes, rejected ones with reasons, things not supported yet, and the length before/after
- `update_proposal(id, summary?, changes[])` → replaces the changes of a waiting proposal ("keep the 3rd slow part")

Each change is one checkbox: `{ "title": "Remove 4 slow stretches", "requested"?: "…", "ops": [ … ] }`. Ops:
`{ "op": "delete_range", "from": 92.4, "to": 128.0 }` (every row, closes the gap),
`{ "op": "set_clip", "clip": "clip_…", "layout": "corner" }`, `split`, `trim_clip`, `move_clip`, `delete_clip`, `add_clip`, `add_row`, `set_row`, `set_shape`,
`{ "op": "add_text", "text": "Ep. 12", "start": 0, "length"?: 3, "kind"?: "title" | "caption" | "callout", "row"?: "…" }` (makes a text row if there is none), `{ "op": "set_text", "clip": "…", "text"?: "…", "kind"?: "…" }`,
`{ "op": "add_captions", "row"?: "Sound 1" }` (P6b: DeskCut replaces it with the exact lines from the transcript, `set_captions`, so Review shows what will be added).
Speed changes and effects not in this list come back as "not supported yet" (logged in `requestedFeatures`).

Placement (same as in the editor, ARCHITECTURE.md → Timeline placement rules): a higher row is in front where clips overlap. Story clips go on Main (the bottom video row), B-roll and overlays on rows above. `add_clip` without `row` goes to Main. A clip placed where its row already has a clip keeps its time and goes on the row above (made if needed); nothing is overwritten. Sound rows all play together.

Style (P6, built):

- `get_brand_kit()` → the kit (fonts, colours, title / caption look), the editing rules that are on, and what this video changed
- `propose_brand_kit(answers[], kit)` → the kit interview result; DeskCut shows the Brand kit dialog (screen 10) and nothing changes until the user saves. Unknown fonts or bad colours fall back to the current kit.
- A video's own style is changed by the user in the Text / Style panels; the AI changes how text looks only through the kit draft (approval required).

Versions (P7, built):

- `propose_short(version?, summary, name?, shape?, layout?, moments[{from, to, title}])` → a proposal whose changes are moments; Review shows "Make 9:16 version", applying makes the new version (the original stays)
- edits in 9:16 versions: `set_layout {layout: camera-top | no-camera | split}`, `set_focus {clip, x? | keys [{at, x}]}` (where the crop looks; keys use timeline times and make it move)
- get_project lists each version's shape, layout and what it was made from; get_timeline shows each strip picture's strip and crop

Transitions, sound and look (P8):

- `check_motion(motion)` → tries a motion (a transition you build yourself) and says what is wrong; nothing changes
- edits: `add_transition {row, at, type | motion, duration?}`, `set_sound {clip, volume?, fadeIn?, fadeOut?, duck?, denoise?}`, `set_look {clip, look?, crop?}` (picture rows only; no crop on Short strips, use `set_focus` there)
- get_timeline shows each clip's fades, ducking, noise clean-up, look and trimmed edges; `deskcut://capabilities` lists the ranges

Keyframes, masks and recipes (P9):

- edits: `set_keyframes {clip, frames [{at, x?, y?, scale?, opacity?, rotation?, blur?, ease?}]}` (picture and text clips; `at` is timeline seconds; rotation in degrees clockwise, blur 0..0.1 of the frame height), `set_mask {clip, mask | null, frames?}` (edge or box, feathered, animatable), `duplicate_clip {clip, above?, id?}` (a copy on a new row above, so text can sit between a shot and its masked copy). `add_clip` / `add_text` / `duplicate_clip` take an `id` so later ops in the same change can use the new clip.
- `apply_recipe(recipe, args)` → fills a recipe's blanks and proposes it as one change in Review.
- `save_recipe(recipe, scope: project | all)` → saves a combination the user liked (only when asked). The app saves it straight away and says so; the user can rename or remove it in Transitions → Recipes.

Export:

- `export(version, preset)` — asks for confirmation in the app first

## What happens with a request the editor can't do

Example: "use fade in left at 8:12" when there is no transition called that.

1. **The model sees the menu.** `deskcut://capabilities` and the tool's allowed values list every transition. The model knows "fade in left" isn't one.
2. **Closest match.** The model picks the nearest option (soft wipe from the left) and sends it with `"requested": "fade in left"`. Review shows **"≈ closest match · not built in"** on that edit.
3. **Build it (P8/P9).** The model writes a motion (`check_motion` tries it) for a transition, or combines keyframes, masks and copies, which it can save as a recipe. Both renderers draw the same numbers, so the preview matches the export.
4. **Honest no.** If nothing is close (e.g. 3D page curl), the tool returns `unsupported` with the supported list. The model says so and suggests alternatives. The request is saved to `requestedFeatures` (your roadmap).

## Validator rules (shared code, runs in the app)

- Every op must exist in `capabilities.ts`, with allowed values only.
- Times must be inside the version; clips/rows must exist and not be locked.
- A proposal can't touch another version unless it says so.
- Rejected edits come back with a reason the AI can read and fix ("8:12 is inside clip c7, no cut there — add `split` first").
- Nothing applies without the user, unless "Apply edits without asking me" is on, and even then export and brand-kit changes still ask.

## Plan first (board before edits)

On by default, per project (Settings → This project → "Plan on the board first, then edit one step at a time").
`propose_edits`, `propose_short` and `apply_recipe` are refused while the board has no steps; the error tells the AI to look at the footage, ask the user, and fill the board with `set_board`.
Each proposal is for one step: `step` (1 = first), or the step marked next. When the proposal arrives, that step becomes "waiting for review"; applying or discarding it in Review moves it to done or back to next.
